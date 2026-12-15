// Corner widget: a tennis ball seen from behind. Drag the dot to choose where the strings meet the
// ball (racket face); drag the arrow tip to choose which way the strings brush across it (swing
// path relative to the face). Moving the dot keeps the swing path, so it changes the spin.
// Redrawn only when params or the outcome change.

import { brushOf, brushWords, clockOf, contactToFace, faceToContact, pathFromBrush } from '../sim/contactPoint';
import type { Outcome } from '../sim/simulate';
import type { SwingParams } from '../sim/swing';

const SIZE = 196; // canvas CSS px
const R = 74; // ball radius on screen
const MAX_BRUSH_DEG = 45;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
// Keep in step with the panel slider ranges.
const LIMITS = { faceEl: [-25, 25], faceAz: [-25, 35], pathEl: [-20, 40], pathAz: [-35, 35] } as const;

export interface ContactBall { render(params: SwingParams, outcome: Outcome): void }

export function createContactBall(el: HTMLElement, params: SwingParams, onChange: () => void): ContactBall {
  el.innerHTML = `
    <div class="cb-title">Contact on the ball <span class="cb-hint">view from behind</span></div>
    <canvas width="${SIZE * 2}" height="${SIZE * 2}" style="width:${SIZE}px;height:${SIZE}px"></canvas>
    <div class="cb-text"></div>
    <div class="cb-help">Drag the <b>dot</b>: where the strings hit. Drag the <b>arrow</b>: which way they brush.</div>`;
  const canvas = el.querySelector('canvas')!;
  const text = el.querySelector<HTMLDivElement>('.cb-text')!;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(2, 2);
  const cx = SIZE / 2, cy = SIZE / 2;

  const face = () => ({ elevationDeg: params.faceElevationDeg, azimuthDeg: params.faceAzimuthDeg });
  const path = () => ({ elevationDeg: params.pathElevationDeg, azimuthDeg: params.pathAzimuthDeg });
  const dotPx = () => { const c = faceToContact(face()); return { x: cx + c.x * R, y: cy - c.y * R }; };
  const arrowTip = () => {
    const d = dotPx(), b = brushOf(face(), path());
    const L = (b.angleDeg / MAX_BRUSH_DEG) * R * 0.95;
    return { x: d.x + b.dir.x * L, y: d.y - b.dir.y * L };
  };

  let drag: 'dot' | 'arrow' | null = null;
  const local = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  canvas.addEventListener('pointerdown', (e) => {
    const p = local(e), tip = arrowTip();
    drag = Math.hypot(p.x - tip.x, p.y - tip.y) < 14 ? 'arrow' : 'dot';
    canvas.setPointerCapture(e.pointerId);
    move(p);
  });
  canvas.addEventListener('pointermove', (e) => { if (drag) move(local(e)); });
  canvas.addEventListener('pointerup', () => { drag = null; });

  function move(p: { x: number; y: number }): void {
    if (drag === 'dot') {
      const f = contactToFace({ x: (p.x - cx) / R, y: (cy - p.y) / R });
      params.faceElevationDeg = round1(clamp(f.elevationDeg, ...LIMITS.faceEl));
      params.faceAzimuthDeg = round1(clamp(f.azimuthDeg, ...LIMITS.faceAz));
    } else if (drag === 'arrow') {
      const d = dotPx();
      const dx = p.x - d.x, dy = d.y - p.y, l = Math.hypot(dx, dy);
      const angle = clamp((l / (R * 0.95)) * MAX_BRUSH_DEG, 0, MAX_BRUSH_DEG);
      const np = pathFromBrush(face(), l > 1e-6 ? { x: dx / l, y: dy / l } : { x: 0, y: 1 }, angle);
      params.pathElevationDeg = round1(clamp(np.elevationDeg, ...LIMITS.pathEl));
      params.pathAzimuthDeg = round1(clamp(np.azimuthDeg, ...LIMITS.pathAz));
    }
    onChange();
  }

  return {
    render(_p, outcome) {
      ctx.clearRect(0, 0, SIZE, SIZE);
      // Ball: felt gradient, seam, clock ticks.
      const g = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.4, R * 0.1, cx, cy, R);
      g.addColorStop(0, '#f1ff8a'); g.addColorStop(0.55, '#d4ec3a'); g.addColorStop(1, '#93a81c');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(cx - R * 1.25, cy, R * 0.95, -0.72, 0.72); ctx.stroke();
      ctx.beginPath(); ctx.arc(cx + R * 1.25, cy, R * 0.95, Math.PI - 0.72, Math.PI + 0.72); ctx.stroke();
      ctx.fillStyle = 'rgba(20,30,10,0.55)';
      ctx.font = '10px ui-monospace, Menlo, monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const [h, label] of [[0, '12'], [3, '3'], [6, '6'], [9, '9']] as const) {
        const a = (h / 12) * Math.PI * 2;
        ctx.fillText(label, cx + Math.sin(a) * (R + 11), cy - Math.cos(a) * (R + 11));
      }
      ctx.strokeStyle = 'rgba(20,30,10,0.25)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(cx - 6, cy); ctx.lineTo(cx + 6, cy); ctx.moveTo(cx, cy - 6); ctx.lineTo(cx, cy + 6); ctx.stroke();

      // Brush arrow and contact dot.
      const d = dotPx(), t = arrowTip();
      const b = brushOf(face(), path());
      if (Math.hypot(t.x - d.x, t.y - d.y) > 4) {
        ctx.strokeStyle = '#ff8a3d'; ctx.fillStyle = '#ff8a3d'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(d.x, d.y); ctx.lineTo(t.x, t.y); ctx.stroke();
        const a = Math.atan2(t.y - d.y, t.x - d.x);
        ctx.beginPath();
        ctx.moveTo(t.x + Math.cos(a) * 4, t.y + Math.sin(a) * 4);
        ctx.lineTo(t.x - Math.cos(a - 0.5) * 11, t.y - Math.sin(a - 0.5) * 11);
        ctx.lineTo(t.x - Math.cos(a + 0.5) * 11, t.y - Math.sin(a + 0.5) * 11);
        ctx.closePath(); ctx.fill();
      }
      ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#1b2430'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(d.x, d.y, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

      const c = faceToContact(face());
      const off = Math.hypot(c.x, c.y);
      const where = off < 0.04 ? 'dead centre' : `${clockOf(c)} o'clock`;
      const brush = b.angleDeg < 2 ? 'straight through' : `${brushWords(b.dir)} (${clockOf(b.dir)} o'clock), ${b.angleDeg.toFixed(0)}°`;
      const kind = spinKind(outcome);
      text.innerHTML = `
        <div><span class="dim">hit at</span> ${where}</div>
        <div><span class="dim">brush</span> ${brush}</div>
        <div><span class="dim">spin</span> ${fmt(outcome.spinRpm)} rpm ${kind}</div>
        <div class="dim">top ${fmt(outcome.topspinRpm)} · side ${fmt(outcome.sidespinRpm)}</div>`;
    },
  };
}

const round1 = (x: number) => Math.round(x * 10) / 10;
const fmt = (x: number) => Math.round(x).toLocaleString('en-US');

function spinKind(o: Outcome): string {
  const top = o.topspinRpm, side = o.sidespinRpm;
  if (o.spinRpm < 600) return '<span class="tag">flat</span>';
  if (top < -300) return '<span class="tag">backspin</span>';
  if (Math.abs(side) > 1.6 * Math.max(top, 0)) return `<span class="tag">slice${side > 0 ? '' : ' (reverse)'}</span>`;
  if (Math.abs(side) > 0.5 * top) return '<span class="tag">kick</span>';
  return '<span class="tag">topspin</span>';
}
