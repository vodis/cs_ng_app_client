import { ChangeDetectionStrategy, Component, Input } from '@angular/core';

/**
 * Crossing-arrows / shuffle motif for cross-token swap suggestions.
 * Host-local cs-ui-style icon (SVG); extract to @vodis/cs-ui when packaged.
 */
@Component({
  selector: 'app-crossing-arrows-icon',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg
      class="crossing-arrows-icon"
      [attr.width]="size"
      [attr.height]="size"
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false">
      <!-- Shuffle / crossing arrows: two diagonals ending in right-pointing heads -->
      <path
        d="M16 3h5v5"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round" />
      <path
        d="M4 20 21 3"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round" />
      <path
        d="M21 16v5h-5"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round" />
      <path
        d="m15 15 6 6"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round" />
      <path
        d="m4 4 5 5"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round" />
    </svg>
  `,
  styles: [
    `
      :host {
        display: inline-flex;
        line-height: 0;
        color: inherit;
      }

      .crossing-arrows-icon {
        display: block;
        flex-shrink: 0;
      }
    `,
  ],
})
export class CrossingArrowsIconComponent {
  @Input() public size = 20;
}
