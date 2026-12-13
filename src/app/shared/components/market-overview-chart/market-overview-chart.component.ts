import {
  AfterViewInit,
  Component,
  ElementRef,
  Input,
  OnChanges,
  OnDestroy,
  SimpleChanges,
  ViewChild,
} from '@angular/core';
import { createElement } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { Liveline } from 'liveline';
import type { LivelinePoint, LivelineSeries } from 'liveline';

export interface MarketOverviewChartSeries {
  id: string;
  label: string;
  color: string;
  points: LivelinePoint[];
}

@Component({
  selector: 'app-market-overview-chart',
  standalone: false,
  templateUrl: './market-overview-chart.component.html',
  styleUrls: ['./market-overview-chart.component.scss'],
})
export class MarketOverviewChartComponent
  implements AfterViewInit, OnChanges, OnDestroy
{
  @Input() public series: MarketOverviewChartSeries[] = [];
  @Input() public timeframe: '1H' | '1D' | '1W' | '1M' | '1Y' = '1W';
  @Input() public ariaLabel = 'Market comparison chart';

  @ViewChild('chartHost', { static: true })
  private chartHost?: ElementRef<HTMLDivElement>;

  private reactRoot?: Root;
  private viewReady = false;

  public ngAfterViewInit(): void {
    this.viewReady = true;
    this.renderChart();
  }

  public ngOnChanges(changes: SimpleChanges): void {
    if (
      this.viewReady &&
      (changes['series'] || changes['timeframe'] || changes['ariaLabel'])
    ) {
      this.renderChart();
    }
  }

  public ngOnDestroy(): void {
    this.reactRoot?.unmount();
    this.reactRoot = undefined;
  }

  private renderChart(): void {
    if (!this.viewReady || !this.chartHost) {
      return;
    }

    if (!this.reactRoot) {
      this.reactRoot = createRoot(this.chartHost.nativeElement);
    }

    const series = this.toLivelineSeries();
    const allPoints = series.flatMap(item => item.data);
    const firstTime = Math.min(...allPoints.map(point => point.time));
    const lastTime = Math.max(...allPoints.map(point => point.time));
    const windowSecs =
      Number.isFinite(firstTime) && Number.isFinite(lastTime)
        ? Math.max(lastTime - firstTime, this.minimumWindowSecs())
        : this.minimumWindowSecs();

    this.chartHost.nativeElement.setAttribute('aria-label', this.ariaLabel);
    this.chartHost.nativeElement.setAttribute('role', 'img');

    this.reactRoot.render(
      createElement(Liveline, {
        key: `${this.timeframe}-${series.map(item => item.id).join('-')}`,
        data: [],
        value: 0,
        series,
        theme: 'dark',
        grid: true,
        scrub: true,
        pulse: true,
        fill: false,
        badge: false,
        momentum: false,
        exaggerate: false,
        referenceLine: this.referenceLineForSeries(series),
        seriesToggleCompact: false,
        window: windowSecs,
        lineWidth: 2.5,
        padding: {
          top: 12,
          right: 72,
          bottom: 18,
          left: 40,
        },
        formatValue: (value: number) => this.formatPercent(value),
        formatTime: (time: number) => this.formatTime(time),
      })
    );
  }

  private toLivelineSeries(): LivelineSeries[] {
    return this.series
      .map(item => ({
        id: item.id,
        label: item.label,
        color: item.color,
        data: item.points,
        value: item.points[item.points.length - 1]?.value ?? 0,
      }))
      .filter(item => item.data.length >= 2);
  }

  private referenceLineForSeries(
    series: LivelineSeries[]
  ): { value: number; label: string } | undefined {
    const values = series.flatMap(item =>
      item.data.map(point => point.value).filter(Number.isFinite)
    );

    if (values.length === 0) {
      return undefined;
    }

    const min = Math.min(...values);
    const max = Math.max(...values);

    if (min <= 0 && max >= 0) {
      return { value: 0, label: '0%' };
    }

    const span = Math.max(max - min, 0.01);
    const distanceToZero = min >= 0 ? min : Math.abs(max);

    if (distanceToZero <= span * 0.35) {
      return { value: 0, label: '0%' };
    }

    return undefined;
  }

  private minimumWindowSecs(): number {
    switch (this.timeframe) {
      case '1Y':
        return 31_536_000;
      case '1M':
        return 2_592_000;
      case '1W':
        return 604_800;
      case '1D':
        return 86_400;
      case '1H':
      default:
        return 3_600;
    }
  }

  private formatTime(time: number): string {
    if (this.timeframe === '1M' || this.timeframe === '1Y') {
      return new Date(time * 1000).toLocaleDateString([], {
        month: 'short',
        day: 'numeric',
        ...(this.timeframe === '1Y' ? { year: '2-digit' as const } : {}),
      });
    }

    if (this.timeframe === '1W') {
      return new Date(time * 1000).toLocaleDateString([], {
        month: 'short',
        day: 'numeric',
      });
    }

    return new Date(time * 1000).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  private formatPercent(value: number): string {
    if (!Number.isFinite(value)) {
      return '--';
    }

    return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;
  }
}
