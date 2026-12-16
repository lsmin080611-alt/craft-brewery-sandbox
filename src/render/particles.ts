import { getTotalLiquidMass } from '../sim/thermodynamics.ts';
import type { SimState } from '../sim/types.ts';
import { STAGE_LAYOUT } from './stageLayout.ts';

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
      const { fermenter: fermLayout, still: stillLayout, diverter: divLayout, condenser: condLayout, bottler: botLayout } = STAGE_LAYOUT;

      // 1. CO2 bubbles inside fermenter liquid
      const ferm = state.nodes.fermenter;
      const fermMass = getTotalLiquidMass(ferm.liquid);
      const fillRatio = Math.min(1, fermMass / ferm.capacity);
      const liqH = 220 * fillRatio;
      const liqBottom = fermLayout.y + fermLayout.h - 8;
      const liqTop = liqBottom - liqH;

      if (state.telemetry.co2Rate > 0.01 && liqH > 12) {
        this.spawnAccum.bubble += Math.min(28, 7 + state.telemetry.co2Rate * 32) * stepDt;
        while (this.spawnAccum.bubble >= 1) {
          this.spawnAccum.bubble -= 1;
          const span = Math.max(10, Math.min(90, liqH - 12));
          const spawnY = Math.max(liqTop + 8, liqBottom - 8 - Math.random() * span);
          this.spawn({
            kind: 'bubble',
            x: fermLayout.x + 18 + Math.random() * (fermLayout.w - 36),
            y: spawnY,
            vx: (Math.random() - 0.5) * 10,
            vy: -34 - Math.random() * 20,
            radius: 2.5 + Math.random() * 3.5,
            life: 0,
            maxLife: 0.9 + Math.random() * 0.5,
          });
        }
      }

      // 2. Wood stove flames inside firebox under copper still
      const heat = state.nodes.still.heatLevel ?? 0;
      if (heat > 0) {
        this.spawnAccum.flame += (heat === 2 ? 26 : 12) * stepDt;
        while (this.spawnAccum.flame >= 1) {
          this.spawnAccum.flame -= 1;
          this.spawn({
            kind: 'flame',
            x: stillLayout.fireboxX + 10 + Math.random() * (stillLayout.fireboxW - 20),
            y: stillLayout.fireboxY + stillLayout.fireboxH - 6,
            vx: (Math.random() - 0.5) * 16,
            vy: -(heat === 2 ? 52 : 34) - Math.random() * 18,
            radius: (heat === 2 ? 7 : 5) + Math.random() * 4,
            life: 0,
            maxLife: heat === 2 ? 0.44 : 0.34,
          });
        }
      }

      // 3. Vapor particles at exhaust hood or condenser entry
      const isVent = state.diverter === 'vent';
      const emitX = isVent ? divLayout.x : condLayout.cx;
      const emitY = isVent ? 10 : condLayout.y + 10;

      if (state.telemetry.methanolVaporRate > 0.02) {
        this.spawnAccum.methanol += Math.min(20, 6 + state.telemetry.methanolVaporRate * 12) * stepDt;
        while (this.spawnAccum.methanol >= 1) {
          this.spawnAccum.methanol -= 1;
          this.spawn({
            kind: 'methanol',
            x: emitX + (Math.random() - 0.5) * 20,
            y: emitY,
            vx: (Math.random() - 0.5) * 20,
            vy: isVent ? -42 - Math.random() * 22 : 16 + Math.random() * 10,
            radius: 5 + Math.random() * 6,
            life: 0,
            maxLife: isVent ? 1.05 : 0.6,
          });
        }
      }

      if (state.telemetry.ethanolVaporRate > 0.02) {
        this.spawnAccum.ethanol += Math.min(22, 6 + state.telemetry.ethanolVaporRate * 10) * stepDt;
        while (this.spawnAccum.ethanol >= 1) {
          this.spawnAccum.ethanol -= 1;
          this.spawn({
            kind: 'ethanol',
            x: emitX + (Math.random() - 0.5) * 20,
            y: emitY,
            vx: (Math.random() - 0.5) * 18,
            vy: isVent ? -38 - Math.random() * 20 : 18 + Math.random() * 10,
            radius: 5 + Math.random() * 5,
            life: 0,
            maxLife: isVent ? 1.0 : 0.6,
          });
        }
      }

      if (state.telemetry.scorchRate > 0.02) {
        this.spawnAccum.scorch += Math.min(18, 5 + state.telemetry.scorchRate * 12) * stepDt;
        while (this.spawnAccum.scorch >= 1) {
          this.spawnAccum.scorch -= 1;
          this.spawn({
            kind: 'scorch',
            x: (isVent ? divLayout.x : stillLayout.cx) + (Math.random() - 0.5) * 24,
            y: isVent ? 10 : stillLayout.domeTopY,
            vx: (Math.random() - 0.5) * 22,
            vy: -44 - Math.random() * 22,
            radius: 7 + Math.random() * 7,
            life: 0,
            maxLife: 1.25,
          });
        }
      }

      // 4. Condenser drips from drain spout into bottle
      if (state.telemetry.condenseRate > 0.03) {
        this.spawnAccum.drip += Math.min(12, 3 + state.telemetry.condenseRate * 4) * stepDt;
        while (this.spawnAccum.drip >= 1) {
          this.spawnAccum.drip -= 1;
          this.spawn({
            kind: 'drip',
            x: botLayout.cx + (Math.random() - 0.5) * 6,
            y: botLayout.drainTopY,
            vx: 0,
            vy: 110 + Math.random() * 25,
            radius: 3.2,
            life: 0,
            maxLife: 0.68,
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
