type Kind = 'smoke' | 'fire' | 'spark' | 'flash' | 'ring';

interface Particle {
  kind: Kind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  grow: number;
}

interface FloatText {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  max: number;
}

const MAX_PARTICLES = 700;

export class Effects {
  private ps: Particle[] = [];
  private texts: FloatText[] = [];

  private add(p: Particle): void {
    if (this.ps.length < MAX_PARTICLES) this.ps.push(p);
  }

  // angle undefined = all directions; otherwise a cone of ±spread around it
  private burst(kind: Kind, x: number, y: number, n: number, speed: number, life: number, size: number, grow: number, angle?: number, spread = Math.PI): void {
    for (let i = 0; i < n; i++) {
      const a = angle === undefined ? Math.random() * Math.PI * 2 : angle + (Math.random() - 0.5) * 2 * spread;
      const v = speed * (0.4 + Math.random() * 0.6);
      const l = life * (0.6 + Math.random() * 0.6);
      this.add({ kind, x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: l, max: l, size: size * (0.7 + Math.random() * 0.6), grow });
    }
  }

  muzzle(x: number, y: number, angle: number): void {
    this.add({ kind: 'flash', x, y, vx: 0, vy: 0, life: 0.08, max: 0.08, size: 26, grow: 0 });
    this.burst('smoke', x, y, 5, 60, 0.8, 10, 22, angle, 0.5);
    this.burst('spark', x, y, 4, 500, 0.15, 2, 0, angle, 0.25);
  }

  explosion(x: number, y: number, scale: number): void {
    this.add({ kind: 'flash', x, y, vx: 0, vy: 0, life: 0.12, max: 0.12, size: 60 * scale, grow: 0 });
    this.add({ kind: 'ring', x, y, vx: 0, vy: 0, life: 0.35, max: 0.35, size: 10, grow: 300 * scale });
    this.burst('fire', x, y, Math.round(14 * scale), 160 * scale, 0.5, 14 * scale, 10);
    this.burst('smoke', x, y, Math.round(12 * scale), 70 * scale, 1.6, 16 * scale, 26);
    this.burst('spark', x, y, Math.round(12 * scale), 420 * scale, 0.4, 2, 0);
  }

  impact(x: number, y: number): void {
    this.burst('spark', x, y, 7, 300, 0.25, 2, 0);
    this.burst('smoke', x, y, 3, 40, 0.7, 8, 16);
  }

  ricochet(x: number, y: number, angle: number): void {
    this.burst('spark', x, y, 10, 500, 0.3, 2, 0, angle, 0.6);
  }

  smoke(x: number, y: number): void {
    this.burst('smoke', x, y, 1, 25, 2.2, 12, 18);
  }

  text(x: number, y: number, text: string, color: string): void {
    this.texts.push({ x, y, text, color, life: 1.1, max: 1.1 });
  }

  update(dt: number): void {
    for (const p of this.ps) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const drag = Math.pow(p.kind === 'spark' ? 0.92 : 0.95, dt * 60);
      p.vx *= drag;
      p.vy *= drag;
      if (p.kind === 'smoke') p.vy -= 8 * dt;
      p.size += p.grow * dt;
      p.life -= dt;
    }
    this.ps = this.ps.filter((p) => p.life > 0);
    for (const t of this.texts) {
      t.y -= 30 * dt;
      t.life -= dt;
    }
    this.texts = this.texts.filter((t) => t.life > 0);
  }

  draw(ctx: CanvasRenderingContext2D): void {
    for (const p of this.ps) {
      if (p.kind !== 'smoke') continue;
      ctx.fillStyle = `rgba(70,68,60,${(p.life / p.max) * 0.45})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.ps) {
      const t = p.life / p.max;
      switch (p.kind) {
        case 'fire':
          ctx.fillStyle = `rgba(255,${Math.round(120 + 110 * t)},40,${t * 0.8})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
          break;
        case 'flash':
          ctx.fillStyle = `rgba(255,236,180,${t})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
          break;
        case 'spark':
          ctx.strokeStyle = `rgba(255,210,120,${t})`;
          ctx.lineWidth = p.size;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03);
          ctx.stroke();
          break;
        case 'ring':
          ctx.strokeStyle = `rgba(255,220,160,${t * 0.6})`;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.stroke();
          break;
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  drawTexts(ctx: CanvasRenderingContext2D): void {
    ctx.font = '700 16px "Chakra Petch", sans-serif';
    ctx.textAlign = 'center';
    for (const t of this.texts) {
      ctx.globalAlpha = Math.min(1, (t.life / t.max) * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.7)';
      ctx.fillText(t.text, t.x + 1, t.y + 1);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, t.x, t.y);
    }
    ctx.globalAlpha = 1;
  }
}
