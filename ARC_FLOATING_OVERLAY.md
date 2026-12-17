# ARC Floating Orb & Desktop Overlay (`ARC_FLOATING_OVERLAY.md`)

## 1. Visual Design
- **Reference Asset:** `public/arc/arc-orb-reference.webp`
- **Aesthetic:** Dark near-black core (`#060709`), thin circular glowing ring illuminated orange/amber (`#FF6D1F` / `#F59E0B`) on the left and cyan/blue (`#22D3EE` / `#38BDF8`) on the right with subtle outer glow.
- **Implementation:** Animated SVG/CSS component (`src/components/presence/ArcOrb.tsx` for Web UI, and `local-agent/companion/orb.{html,css,js}` for Windows Desktop Companion) supporting `prefers-reduced-motion`.

## 2. Supported Window & Visual States
All **9 Orb States** (`src/presence/orb-state.ts`):
`sleeping`, `waking`, `listening`, `thinking`, `executing`, `awaiting_approval`, `success`, `error`, `muted`.

## 3. Windows Desktop Companion Behaviour (`local-agent/companion/main.js`)
- Genuine **Electron** `BrowserWindow` configured with `frame: false`, `transparent: true`, `alwaysOnTop: true`, `contextIsolation: true`, `nodeIntegration: false`.
- **Features:** Multi-monitor work-area positioning, DPI scaling awareness, Escape key dismissal (`dismiss()`), expandable task panel toggle, emergency stop button, text input fallback, and System Tray controls.
