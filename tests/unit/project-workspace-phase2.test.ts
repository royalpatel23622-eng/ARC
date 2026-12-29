import { describe, expect, it } from 'vitest';
import {
  ALL_PROJECT_WORKSPACE_SECTIONS,
  resolveProjectEnabledSections,
  resolveProjectTemplate,
} from '@/lib/domain/project-intelligence';

describe('ARC 2.0 Phase 2 — Configurable Project Workspace', () => {
  it('lists all 14 project workspace sections', () => {
    expect(ALL_PROJECT_WORKSPACE_SECTIONS).toHaveLength(14);
    const ids = ALL_PROJECT_WORKSPACE_SECTIONS.map((s) => s.id);
    expect(ids).toContain('overview');
    expect(ids).toContain('engineering');
    expect(ids).toContain('business_metrics');
    expect(ids).toContain('ai_analyst');
    expect(ids).toContain('settings');
  });

  it('honors persisted workspace_template and falls back cleanly when invalid or null', () => {
    expect(
      resolveProjectTemplate({
        name: 'Custom App',
        category: 'Other',
        description: '',
        workspace_template: 'research',
      })
    ).toBe('research');

    expect(
      resolveProjectTemplate({
        name: 'LeadSense',
        category: 'Venture',
        description: '',
        workspace_template: 'invalid_tpl',
      })
    ).toBe('saas_startup');
  });

  it('respects custom enabled_sections while keeping overview and settings reachable', () => {
    const sections = resolveProjectEnabledSections({
      name: 'My Custom Workspace',
      category: 'Personal',
      description: '',
      workspace_template: 'personal',
      enabled_sections: ['tasks', 'finance', 'nonexistent_section'],
    });

    expect(sections).toContain('overview');
    expect(sections).toContain('settings');
    expect(sections).toContain('tasks');
    expect(sections).toContain('finance');
    expect(sections).not.toContain('engineering');
    expect(sections).not.toContain('nonexistent_section');
  });
});
