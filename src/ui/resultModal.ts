import type { SpiritResult } from '../data/spirits.ts';

export class ResultModal {
  private root: HTMLElement;
  private onClose: () => void;

  constructor(root: HTMLElement, onClose: () => void) {
    this.root = root;
    this.onClose = onClose;
  }

  show(result: SpiritResult): void {
    const metricRows: Array<{ label: string; value: number; color: string }> = [
      { label: '도수 (ABV)', value: result.metrics.abv, color: '#f59e0b' },
      { label: '단맛', value: result.metrics.sweetness, color: '#ec4899' },
      { label: '산도', value: result.metrics.acidity, color: '#eab308' },
      { label: '탄맛', value: result.metrics.scorch, color: '#78716c' },
      { label: '독성 (메탄올)', value: result.metrics.toxicity, color: '#22c55e' },
    ];

    const barsHtml = metricRows
      .map(
        (m) => `
        <div class="metric-row">
          <div class="metric-header">
            <span>${m.label}</span>
            <span>${m.value.toFixed(1)}%</span>
          </div>
          <div class="metric-track">
            <div class="metric-fill" style="width:${Math.min(100, m.value)}%;background:${m.color};"></div>
          </div>
        </div>
      `
      )
      .join('');

    const badgeText =
      result.category === 'empty'
        ? `${result.volumeMl} mL`
        : result.bottleCount > 0
          ? `${result.volumeMl} mL · ${result.bottleCount}병 병입 완료`
          : `${result.volumeMl} mL · 시음용 병입 완료`;

    this.root.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true">
        <div class="modal-badge">${badgeText}</div>
        <h2 class="modal-title">${result.name}</h2>
        <p class="modal-comment">"${result.comment}"</p>
        <div class="metrics-list">${barsHtml}</div>
        <button type="button" class="btn btn-primary modal-close-btn">계속 양조하기</button>
      </div>
    `;

    this.root.classList.remove('hidden');
    this.root.setAttribute('aria-hidden', 'false');

    const closeBtn = this.root.querySelector<HTMLButtonElement>('.modal-close-btn');
    closeBtn?.addEventListener('click', () => {
      this.hide();
      this.onClose();
    });
  }

  hide(): void {
    this.root.classList.add('hidden');
    this.root.setAttribute('aria-hidden', 'true');
  }
}
