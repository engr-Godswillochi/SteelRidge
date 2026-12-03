const BLOCKED_KEYS = new Set([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright']);

export class Input {
  private keys = new Set<string>();
  private pressed = new Set<string>();
  mouse = { x: 0, y: 0, down: false };
  // Phones and tablets play with thumb sticks; a real mouse switches back
  touch = matchMedia('(pointer: coarse)').matches;
  onMode: (touch: boolean) => void = () => {};

  constructor(canvas: HTMLCanvasElement) {
    addEventListener(
      'pointerdown',
      (e) => {
        const t = e.pointerType === 'touch' || e.pointerType === 'pen';
        if (t !== this.touch) {
          this.touch = t;
          this.mouse.down = false;
          this.onMode(t);
        }
      },
      true,
    );
    addEventListener('keydown', (e) => {
      // Typing a username shouldn't pause or mute the game
      if (e.target instanceof HTMLInputElement) return;
      const k = e.key.toLowerCase();
      if (!this.keys.has(k)) this.pressed.add(k);
      this.keys.add(k);
      if (BLOCKED_KEYS.has(k) && !(e.target instanceof HTMLButtonElement)) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    addEventListener('blur', () => {
      this.keys.clear();
      this.mouse.down = false;
    });
    addEventListener('mousemove', (e) => {
      this.mouse.x = e.clientX;
      this.mouse.y = e.clientY;
    });
    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0) this.mouse.down = true;
    });
    addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouse.down = false;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  down(...ks: string[]): boolean {
    return ks.some((k) => this.keys.has(k));
  }

  // True once per key press
  consume(k: string): boolean {
    return this.pressed.delete(k);
  }

  endFrame(): void {
    this.pressed.clear();
  }
}
