import type { SimState } from '../sim/types.ts';

export type ParticleKind = 'bubble' | 'methanol' | 'ethanol' | 'scorch' | 'flame' | 'drip';

interface Particle {
  kind: ParticleKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  life: number;
  maxLife: number;
}

const MAX_PARTICLES = 220;

export class ParticleSystem {
  private particles: Particle[] = [];
  private spawnAccum: Record<ParticleKind, number> = {
    bubble: 0,
    methanol: 0,
    ethanol: 0,
    scorch: 0,
    flame: 0,
    drip: 0,
  };

  reset(): void {
    this.particles.length = 0;
    this.spawnAccum = {
      bubble: 0,
      methanol: 0,
      ethanol: 0,
      scorch: 0,
      flame: 0,
      drip: 0,
    };
  }

  private spawn(p: Particle): void {
    if (this.particles.length >= MAX_PARTICLES) {
      this.particles.shift();
    }
    this.particles.push(p);
  }

  update(state: SimState, dt: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    const speedMult = state.paused ? 0 : state.speed;
    const stepDt = safeDt * Math.max(0.4, Math.min(speedMult, 2));

    if (!state.paused) {
      // 1. CO2 bubbles in fermenter
      if (state.telemetry.co2Rate > 0.01) {
        this.spawnAccum.bubble += Math.min(28, 7 + state.telemetry.co2Rate * 32) * stepDt;
        while (this.spawnAccum.bubble >= 1) {
          this.spawnAccum.bubble -= 1;
          this.spawn({
            kind: 'bubble',
            x: 118 + Math.random() * 124,
            y: 455 - Math.random() * 60,
            vx: (Math.random() - 0.5) * 10,
            vy: -38 - Math.random() * 25,
            radius: 2.5 + Math.random() * 3.5,
            life: 0,
            maxLife: 1.1 + Math.random() * 0.6,
          });
        }
      }

      // 2. Wood stove flames under copper still
      const heat = state.nodes.still.heatLevel ?? 0;
      if (heat > 0) {
        this.spawnAccum.flame += (heat === 2 ? 26 : 12) * stepDt;
        while (this.spawnAccum.flame >= 1) {
          this.spawnAccum.flame -= 1;
          this.spawn({
            kind: 'flame',
            x: 428 + Math.random() * 104,
            y: 525 + Math.random() * 8,
            vx: (Math.random() - 0.5) * 18,
            vy: -(heat === 2 ? 68 : 42) - Math.random() * 24,
            radius: (heat === 2 ? 7 : 5) + Math.random() * 4,
            life: 0,
            maxLife: heat === 2 ? 0.48 : 0.38,
          });
        }
      }

      // 3. Vapor particles at exhaust vent or condenser
      const isVent = state.diverter === 'vent';
      const emitX = isVent ? 710 : 870;
      const emitY = isVent ? 128 : 250;

      if (state.telemetry.methanolVaporRate > 0.02) {
        this.spawnAccum.methanol += Math.min(20, 6 + state.telemetry.methanolVaporRate * 12) * stepDt;
        while (this.spawnAccum.methanol >= 1) {
          this.spawnAccum.methanol -= 1;
          this.spawn({
            kind: 'methanol',
            x: emitX + (Math.random() - 0.5) * 18,
            y: emitY,
            vx: (Math.random() - 0.5) * 22,
            vy: isVent ? -42 - Math.random() * 25 : 14 + Math.random() * 10,
            radius: 5 + Math.random() * 6,
            life: 0,
            maxLife: isVent ? 1.2 : 0.65,
          });
        }
      }

      if (state.telemetry.ethanolVaporRate > 0.02) {
        this.spawnAccum.ethanol += Math.min(22, 6 + state.telemetry.ethanolVaporRate * 10) * stepDt;
        while (this.spawnAccum.ethanol >= 1) {
          this.spawnAccum.ethanol -= 1;
          this.spawn({
            kind: 'ethanol',
            x: emitX + (Math.random() - 0.5) * 18,
            y: emitY,
            vx: (Math.random() - 0.5) * 20,
            vy: isVent ? -40 - Math.random() * 20 : 16 + Math.random() * 10,
            radius: 5 + Math.random() * 5,
            life: 0,
            maxLife: isVent ? 1.15 : 0.65,
          });
        }
      }

      if (state.telemetry.scorchRate > 0.02) {
        this.spawnAccum.scorch += Math.min(18, 5 + state.telemetry.scorchRate * 12) * stepDt;
        while (this.spawnAccum.scorch >= 1) {
          this.spawnAccum.scorch -= 1;
          this.spawn({
            kind: 'scorch',
            x: (isVent ? 710 : 480) + (Math.random() - 0.5) * 26,
            y: isVent ? 125 : 220,
            vx: (Math.random() - 0.5) * 24,
            vy: -48 - Math.random() * 26,
            radius: 7 + Math.random() * 7,
            life: 0,
            maxLife: 1.35,
          });
        }
      }

      // 4. Condenser drips into bottler
      if (state.telemetry.condenseRate > 0.03) {
        this.spawnAccum.drip += Math.min(12, 3 + state.telemetry.condenseRate * 4) * stepDt;
        while (this.spawnAccum.drip >= 1) {
          this.spawnAccum.drip -= 1;
          this.spawn({
            kind: 'drip',
            x: 1030 + (Math.random() - 0.5) * 6,
            y: 365,
            vx: 0,
            vy: 95 + Math.random() * 30,
            radius: 3.2,
            life: 0,
            maxLife: 0.72,
          });
        }
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += safeDt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;
    }
  }

  draw(ctx: CanvasRenderingContext2D): void {
    for (const p of this.particles) {
      const t = p.life / p.maxLife;
      const alpha = Math.max(0, 1 - t);

      ctx.save();
      if (p.kind === 'bubble') {
        ctx.fillStyle = `rgba(255, 248, 225, ${alpha * 0.32})`;
        ctx.strokeStyle = `rgba(255, 250, 235, ${alpha * 0.9})`;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (p.kind === 'flame') {
        ctx.fillStyle = t < 0.45 ? `rgba(255, 210, 80, ${alpha})` : `rgba(240, 90, 32, ${alpha})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius * (1 - t * 0.4), 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'methanol') {
        ctx.fillStyle = `rgba(92, 230, 122, ${alpha * 0.68})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius * (1 + t * 0.8), 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'ethanol') {
        ctx.fillStyle = `rgba(247, 201, 72, ${alpha * 0.7})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius * (1 + t * 0.7), 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'scorch') {
        ctx.fillStyle = `rgba(34, 28, 25, ${alpha * 0.78})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius * (1 + t * 0.9), 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'drip') {
        ctx.fillStyle = `rgba(240, 224, 175, ${alpha * 0.9})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }
}
