// Playback controls: play/pause, scrub, speed, jump to contact. Plain DOM, no framework.

export interface TransportState {
  playing: boolean;
  speed: number;
  time: number;
  duration: number;
}

export interface Transport {
  sync(state: TransportState, phase: string): void;
}

export function createTransport(el: HTMLElement, state: TransportState, hooks: { seek(t: number): void; toContact(): void; onInput(): void }): Transport {
  el.innerHTML = `
    <button class="play" title="Play / pause (space)">❚❚</button>
    <input class="scrub" type="range" min="0" max="1000" value="0" />
    <span class="time"></span>
    <span class="phase"></span>
    <button class="contact" title="Jump to contact (c)">contact</button>
    <select class="speed" title="Playback speed">
      <option value="1">1×</option><option value="0.5">½×</option>
      <option value="0.25" selected>¼×</option><option value="0.1">⅒×</option><option value="0.04">1/25×</option>
    </select>`;
  const play = el.querySelector<HTMLButtonElement>('.play')!;
  const scrub = el.querySelector<HTMLInputElement>('.scrub')!;
  const time = el.querySelector<HTMLSpanElement>('.time')!;
  const phase = el.querySelector<HTMLSpanElement>('.phase')!;
  const speed = el.querySelector<HTMLSelectElement>('.speed')!;
  state.speed = Number(speed.value);

  let dragging = false;
  scrub.addEventListener('pointerdown', () => { dragging = true; });
  window.addEventListener('pointerup', () => { dragging = false; });
  const toggle = () => { state.playing = !state.playing; hooks.onInput(); };
  play.addEventListener('click', toggle);
  scrub.addEventListener('input', () => {
    state.playing = false;
    hooks.seek((Number(scrub.value) / 1000) * state.duration);
  });
  speed.addEventListener('change', () => { state.speed = Number(speed.value); hooks.onInput(); });
  el.querySelector('.contact')!.addEventListener('click', hooks.toContact);
  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement && e.target.type !== 'range') return;
    if (e.code === 'Space') { e.preventDefault(); toggle(); }
    if (e.key === 'c') hooks.toContact();
  });

  let lastText = '';
  return {
    sync(s, phaseName) {
      const text = `${s.time.toFixed(2)} s`;
      if (text !== lastText) { time.textContent = text; lastText = text; }
      if (phase.textContent !== phaseName) phase.textContent = phaseName;
      const icon = s.playing ? '❚❚' : '▶';
      if (play.textContent !== icon) play.textContent = icon;
      if (!dragging) scrub.value = String(Math.round((s.time / s.duration) * 1000));
    },
  };
}
