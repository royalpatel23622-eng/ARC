const shell = document.getElementById('shell');
const stateLabel = document.getElementById('state-label');
const greetingEl = document.getElementById('greeting');
const detailEl = document.getElementById('detail');
const expandBtn = document.getElementById('expand-btn');
const stopBtn = document.getElementById('stop-btn');
const closeBtn = document.getElementById('close-btn');
const form = document.getElementById('cmd-form');
const input = document.getElementById('cmd-input');

let expanded = false;

function applyState(payload) {
  if (!payload) return;
  const st = String(payload.state || 'sleeping');
  shell.setAttribute('data-state', st);
  stateLabel.textContent = st.replace('_', ' ');
  greetingEl.textContent = st === 'error' ? 'ARC needs your attention' : payload.greeting || '';
  if (payload.detail) detailEl.textContent = payload.detail;
}

window.arcCompanion?.onOverlayState(applyState);

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    window.arcCompanion?.dismiss();
  }
});

expandBtn?.addEventListener('click', () => {
  expanded = !expanded;
  window.arcCompanion?.toggleExpand(expanded);
  expandBtn.textContent = expanded ? 'Compact' : 'Panel';
});

stopBtn?.addEventListener('click', () => {
  window.arcCompanion?.emergencyStop();
  applyState({ state: 'error', detail: 'Emergency stop signaled.' });
});

closeBtn?.addEventListener('click', () => {
  window.arcCompanion?.dismiss();
});

form?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = (input.value || '').trim();
  if (!text) return;
  input.value = '';
  if (/^(?:arc\s+)?(?:go\s+to\s+sleep|sleep|stand\s+by)/i.test(text)) {
    window.arcCompanion?.sleep();
    return;
  }
  applyState({ state: 'thinking', detail: `Sending: ${text}` });
  const res = await window.arcCompanion?.submitCommand(text);
  if (res && !res.ok) {
    applyState({ state: 'error', detail: res.data?.error || 'Check the Local Agent connection.' });
  }
});
