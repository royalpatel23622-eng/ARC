'use client';

import React from 'react';

function isSafeLink(url: string): boolean {
  const trimmed = url.trim();
  return (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/')
  );
}

/**
 * Renders inline Markdown tokens (**bold**, *italic*, `code`, [label](url)) cleanly
 * with accessible contrast and safe word-breaking on narrow mobile screens.
 */
function renderInline(text: string): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const pattern =
    /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\((?:https?:\/\/[^)]+|\/[^)]*)\))/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyCounter = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    const k = `tok-${keyCounter++}`;
    if (token.startsWith('**') && token.endsWith('**')) {
      tokens.push(
        <strong key={k} className="font-semibold text-[#FAF3E1]">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      tokens.push(
        <em key={k} className="italic text-[#F5E7C6]">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      tokens.push(
        <code
          key={k}
          className="arc-mono rounded-md bg-[#121216] border border-[#34343C] px-1.5 py-0.5 text-[12px] text-[#F5E7C6] break-all"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch && isSafeLink(linkMatch[2])) {
        tokens.push(
          <a
            key={k}
            href={linkMatch[2]}
            target={linkMatch[2].startsWith('http') ? '_blank' : undefined}
            rel={linkMatch[2].startsWith('http') ? 'noopener noreferrer' : undefined}
            className="text-[#FF6D1F] underline underline-offset-2 hover:opacity-90 break-words"
          >
            {linkMatch[1]}
          </a>
        );
      } else {
        tokens.push(token);
      }
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    tokens.push(text.slice(lastIndex));
  }

  return tokens;
}

/**
 * Lightweight accessible Markdown formatter for ARC assistant replies.
 * Improves readability (paragraph rhythm, heading scale, list spacing, horizontal code scroll)
 * with zero extra runtime dependencies.
 */
export function FormattedChatMessage({ content }: { content: string }) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let idx = 0;
  let blockKey = 0;

  while (idx < lines.length) {
    const line = lines[idx];
    const trimmed = line.trim();

    if (!trimmed) {
      idx += 1;
      continue;
    }

    // 1. Fenced code block
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      idx += 1;
      while (idx < lines.length && !lines[idx].trim().startsWith('```')) {
        codeLines.push(lines[idx]);
        idx += 1;
      }
      idx += 1; // skip closing ```
      blocks.push(
        <div
          key={`blk-${blockKey++}`}
          className="my-2 overflow-hidden rounded-xl border border-[#34343D] bg-[#111115]"
        >
          {lang && (
            <div className="arc-mono border-b border-[#27272E] px-3 py-1 text-[10px] uppercase tracking-wider text-[#A39E93]">
              {lang}
            </div>
          )}
          <pre className="arc-mono overflow-x-auto p-3 text-xs leading-relaxed text-[#F5E7C6]">
            <code>{codeLines.join('\n')}</code>
          </pre>
        </div>
      );
      continue;
    }

    // 2. Headings (# .. ###)
    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      blocks.push(
        <div
          key={`blk-${blockKey++}`}
          className={
            level === 1
              ? 'font-editorial pt-1 text-lg font-medium tracking-tight text-[#FAF3E1]'
              : level === 2
                ? 'font-editorial pt-1 text-base font-medium text-[#FAF3E1]'
                : 'pt-1 text-sm font-semibold text-[#F5E7C6]'
          }
        >
          {renderInline(headingMatch[2])}
        </div>
      );
      idx += 1;
      continue;
    }

    // 3. Unordered list (- / * / •)
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (idx < lines.length && /^\s*[-*•]\s+/.test(lines[idx])) {
        items.push(lines[idx].replace(/^\s*[-*•]\s+/, '').trim());
        idx += 1;
      }
      blocks.push(
        <ul
          key={`blk-${blockKey++}`}
          className="list-disc space-y-2 pl-5 text-sm leading-[1.65] text-[#FAF3E1]/95 marker:text-[#FF6D1F]"
        >
          {items.map((item, i) => (
            <li key={i} className="break-words pl-0.5">
              {renderInline(item)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // 4. Ordered list (1. / 2.)
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (idx < lines.length && /^\s*\d+[.)]\s+/.test(lines[idx])) {
        items.push(lines[idx].replace(/^\s*\d+[.)]\s+/, '').trim());
        idx += 1;
      }
      blocks.push(
        <ol
          key={`blk-${blockKey++}`}
          className="list-decimal space-y-2 pl-5 text-sm leading-[1.65] text-[#FAF3E1]/95 marker:font-mono marker:text-xs marker:text-[#FF6D1F]"
        >
          {items.map((item, i) => (
            <li key={i} className="break-words pl-0.5">
              {renderInline(item)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // 5. Horizontal rule
    if (/^[-*_]{3,}$/.test(trimmed)) {
      blocks.push(<hr key={`blk-${blockKey++}`} className="border-[#32323A] my-2" />);
      idx += 1;
      continue;
    }

    // 6. Standard paragraph (coalesce consecutive non-empty plain lines)
    const paraLines: string[] = [trimmed];
    idx += 1;
    while (
      idx < lines.length &&
      lines[idx].trim() &&
      !/^(#{1,3}\s+|[-*•]\s+|\d+[.)]\s+|```|[-*_]{3,}$)/.test(lines[idx].trim())
    ) {
      paraLines.push(lines[idx].trim());
      idx += 1;
    }

    blocks.push(
      <p
        key={`blk-${blockKey++}`}
        className="text-sm leading-[1.68] text-[#FAF3E1]/95 break-words"
      >
        {renderInline(paraLines.join(' '))}
      </p>
    );
  }

  return <div className="space-y-3 max-w-full overflow-hidden">{blocks}</div>;
}
