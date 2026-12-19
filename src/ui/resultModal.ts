import type { SpiritResult } from '../data/spirits.ts';

export class ResultModal {
  private root: HTMLElement;
  private onClose: () => void;
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;
  private backdropHandler: ((e: MouseEvent) => void) | null = null;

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
          ? `${result.volumeMl} mL · ${result.bottleCount}병`
          : `${result.volumeMl} mL · 시음용 1병`;

    const gradeHtml =
      result.category === 'empty'
        ? ''
        : `<span class="grade-pill grade-${result.grade}">${result.grade}급</span>`;

    const priceNoteHtml =
      result.category === 'empty'
        ? ''
        : `<p class="modal-price-note">기준가 <strong>${result.basePricePerBottle}G/병</strong> · 저장고에 보관되었습니다</p>`;

    this.root.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-spirit-title">
        <div class="modal-grid">
          <div class="modal-summary">
            <div>
              <div class="modal-badge-row">
                ${gradeHtml}
                <span class="modal-badge">${badgeText}</span>
              </div>
              <h2 class="modal-title" id="modal-spirit-title">${result.name}</h2>
              <p class="modal-comment">"${result.comment}"</p>
              ${priceNoteHtml}
            </div>
            <button type="button" class="btn btn-primary modal-close-btn">계속 양조하기</button>
          </div>
          <div class="modal-metrics">
            <div class="metrics-list">${barsHtml}</div>
          </div>
        </div>
      </div>
    `;

    this.root.classList.remove('hidden');
    this.root.setAttribute('aria-hidden', 'false');

    const close = (): void => {
      this.hide();
      this.onClose();
    };

    const closeBtn = this.root.querySelector<HTMLButtonElement>('.modal-close-btn');
    closeBtn?.addEventListener('click', close);

    this.detachListeners();
    this.backdropHandler = (e: MouseEvent) => {
      if (e.target === this.root) {
        close();
      }
    };
    this.keydownHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
      }
    };
    this.root.addEventListener('click', this.backdropHandler);
    window.addEventListener('keydown', this.keydownHandler);
  }

  private detachListeners(): void {
    if (this.backdropHandler) {
      this.root.removeEventListener('click', this.backdropHandler);
      this.backdropHandler = null;
    }
    if (this.keydownHandler) {
      window.removeEventListener('keydown', this.keydownHandler);
      this.keydownHandler = null;
    }
  }

  hide(): void {
    this.detachListeners();
    this.root.classList.add('hidden');
    this.root.setAttribute('aria-hidden', 'true');
  }
}
