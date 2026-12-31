import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const serverOnly = new Set(['integration_connections', 'integration_secrets', 'integration_oauth_nonces', 'push_subscriptions', 'push_rate_limits', 'project_integration_connections', 'agent_device_credentials', 'essential_members', 'essential_receipts']);
const policyName = '"?([a-z_][a-z_0-9]*)"?';
const tableName = '(?:public\\.)?"?([a-z_][a-z_0-9]*)"?';

function expandLoops(sql: string) {
  return sql.replace(/foreach tbl in array array\s*\[([^\]]+)\]\s*loop([\s\S]*?)end loop;/gi, (_, list: string, body: string) => {
    const statements = [...body.matchAll(/execute format\(\s*'([^']+)'\s*,\s*tbl(?:\s*,\s*tbl)*\s*\)/gi)];
    return [...list.matchAll(/'(\w+)'/g)].flatMap(([, table]) =>
      statements.map(([, template]) => template.replaceAll('%s', table))
    ).join('\n');
  });
}

function checkRls(migrations: string) {
  const sql = expandLoops(migrations.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, '')).toLowerCase().replace(/\s+/g, ' ');
  const tables = new Set([...sql.matchAll(new RegExp('create table (?:if not exists )?' + tableName + '\\s*\\(', 'g'))].map(m => m[1]));
  expect(tables.size).toBeGreaterThan(0);
  const declarations = [...sql.matchAll(/\bcreate table\b/g)];
  const understood = [...sql.matchAll(new RegExp('create table (?:if not exists )?' + tableName + '\\s*\\(', 'g'))];
  expect(understood.length, 'Every table declaration must be understood by the audit').toBe(declarations.length);
  for (const table of tables) {
    const target = '(?:public\\.)?"?' + table + '"?';
    const rls = [...sql.matchAll(new RegExp('alter table ' + target + ' (enable|disable) row level security', 'g'))];
    expect(rls.at(-1)?.[1], table + ' RLS').toBe('enable');
    const policies = new Map<string,string>();
    const ddl = new RegExp('(create|drop) policy (?:if exists )?' + policyName + '\\s+on ' + target + '(?=\\s|;)([^;]*);', 'g');
    for (const [, op, name, body] of sql.matchAll(ddl)) {
      if (op === 'drop') policies.delete(name);
      else policies.set(name, body.replace(/\s+/g, ' ').trim());
    }
    expect(policies.size, table + ' policies').toBeGreaterThan(0);
    if (serverOnly.has(table)) {
      for (const body of policies.values()) {
        expect(body, table).toMatch(/^as restrictive for all to (?:authenticated, anon|anon, authenticated) using \(false\) with check \(false\)$/);
      }
      const rights = [...sql.matchAll(new RegExp('(grant|revoke) ([^;]+?) on (?:table )?' + target + ' (?:from|to) ([^;]+);', 'g'))];
      for (const role of ['public', 'anon', 'authenticated']) {
        const change = rights.filter(m => m[3].split(',').map(s => s.trim()).includes(role)).at(-1);
        expect(change?.slice(1,3), table + ' grants for ' + role).toEqual(['revoke', 'all']);
      }
      continue;
    }
    const owner = table === 'profiles' ? 'id' : 'user_id';
    for (const body of policies.values()) {
      const predicate = '(auth.uid() = ' + owner + ')';
      const command = body.match(/for (all|select|insert|update|delete)\b/)?.[1];
      expect(command, table + ' command').toBeDefined();
      const clauses = [
        command === 'insert' ? '' : 'using ' + predicate,
        command === 'delete' || command === 'select' ? '' : 'with check ' + predicate,
      ].filter(Boolean).join(' ');
      expect([`for ${command} ${clauses}`, `for ${command} to authenticated ${clauses}`], table).toContain(body);
    }
  }
}

it('checks the effective owner and private-table policies across all migrations', () => {
  const directory = join(process.cwd(), 'supabase', 'migrations');
  checkRls(readdirSync(directory).filter(name => name.endsWith('.sql')).sort()
    .map(name => readFileSync(join(directory, name), 'utf8')).join('\n'));
});

it.each(['disable row level security', 'drop policy if exists own on public.example', 'create policy leak on public.example for select using (true)', 'alter table public.example disable\nrow level security'])('detects a later regression: %s', change => {
  const sql = 'create table public.example (id uuid); alter table public.example enable row level security; create policy own on public.example for all using (auth.uid() = user_id) with check (auth.uid() = user_id);';
  expect(() => checkRls(sql + (change.startsWith('disable') ? 'alter table public.example ' : '') + change + ';')).toThrow();
});
