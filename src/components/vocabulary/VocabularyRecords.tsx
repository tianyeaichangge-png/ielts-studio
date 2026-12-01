import { useEffect, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { dayStart, studyStats, windowDays } from '../../lib/vocabularyStudy';
import type { VocabularyStudy } from '../../lib/vocabularyStudy';
import { shortDate } from './VocabularyUI';

const HEATMAP_WEEKS = 26;
const calendarDate = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });
const trendTickIndexes = [0, 7, 14, 21, 27];

export function VocabularyRecords({ study, now, onBack }: { study: VocabularyStudy; now: number; onBack: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);

  const stats = studyStats(study, now);
  const history = windowDays(now, -27, 28);
  let previous = 0;
  for (const [date, count] of stats.growth) {
    if (date >= history[0]) break;
    previous = count;
  }
  const trend = history.map(date => {
    previous = stats.growth.get(date) ?? previous;
    return previous;
  });
  const trendTicks = chartTicks(trend);
  const forecast = windowDays(now, 1, 7).map(date => ({ date, count: stats.forecast.get(date) ?? 0 }));
  const forecastTicks = chartTicks(forecast.map(day => day.count));

  return <>
    <button className="vs-back" onClick={onBack}><ArrowLeft size={17} />背单词</button>
    <header className="vs-page-head">
      <h1 ref={heading} tabIndex={-1}>学习记录</h1>
    </header>
    <div className="vs-record-grid">
      <LearningHeatmap now={now} stats={stats} />
      <article className="vs-record">
        <h2>稳定记忆增长<span>{stats.stable} 词</span></h2>
        <RecordChart
          label={'过去 28 天每日稳定记忆词数：' + history.map((date, index) => shortDate.format(date) + ' ' + trend[index] + ' 词').join('；')}
          ticks={trendTicks}
          dates={trendTickIndexes.map(index => ({ date: history[index], position: 100 * index / (history.length - 1) }))}>
          <GrowthLine counts={trend} maximum={trendTicks[0]} />
        </RecordChart>
      </article>
      <article className="vs-record vs-forecast-record">
        <h2>未来 7 天复习量<span>词</span></h2>
        <RecordChart
          label={'未来 7 天复习量：' + forecast.map(({ date, count }) => calendarDate.format(date) + ' ' + count + ' 词').join('；')}
          ticks={forecastTicks}
          dates={forecast.map(({ date }, index) => ({ date, position: 100 * (index + .5) / forecast.length }))}>
          <div className="vs-forecast-bars">
            {forecast.map(({ date, count }) =>
              <div key={date} className="vs-forecast-bar" data-ceiling={count === forecastTicks[0]}
                style={{ '--vs-bar-height': 100 * count / forecastTicks[0] + '%' } as CSSProperties}
                title={calendarDate.format(date) + ' · ' + count + ' 词'}><small>{count}</small></div>)}
          </div>
        </RecordChart>
      </article>
    </div>
  </>;
}

function LearningHeatmap({ now, stats }: { now: number; stats: ReturnType<typeof studyStats> }) {
  const today = dayStart(now);
  const weekday = (new Date(today).getDay() + 6) % 7;
  const days = windowDays(now, -(HEATMAP_WEEKS - 1) * 7 - weekday, HEATMAP_WEEKS * 7);
  const months = days.flatMap((date, index) => {
    const day = new Date(date);
    if (date > today || (index > 0 && day.getDate() !== 1)) return [];
    return [{ week: Math.floor(index / 7), month: day.getMonth() + 1 }];
  });
  if ((months[1]?.week ?? Infinity) < 3) months.shift();
  return <article className="vs-record vs-heat-record">
    <h2>学习热力图 <span>连续学习 <b>{stats.streak}</b> 天</span></h2>
    <div className="vs-heat-grid" role="group" aria-label="最近 26 周学习记录">
      {months.map(({ week, month }) =>
        <span className="vs-heat-month" key={week}
          style={{ gridColumn: week + 2, justifySelf: week > 23 ? 'end' : 'start' }}>{month}月</span>)}
      {['一', '三', '五', '日'].map((label, index) =>
        <span className="vs-heat-weekday" key={label} style={{ gridRow: 2 + 2 * index }}>{label}</span>)}
      {days.map((date, index) => {
        if (date > today) return null;
        const { newWords, reviews } = stats.activity.get(date) ?? { newWords: 0, reviews: 0 };
        const count = newWords + reviews;
        const detail = calendarDate.format(date) + ' · 新学 ' + newWords + ' 词 · 复习 ' + reviews + ' 次';
        const level = count === 0 ? 0 : count < 5 ? 1 : count < 15 ? 2 : 3;
        return <span className="vs-heat-cell" key={date} data-level={level} data-today={date === today}
          style={{ gridRow: 2 + index % 7, gridColumn: 2 + Math.floor(index / 7) }}
          title={detail} aria-label={detail} />;
      })}
    </div>
    <div className="vs-heat-legend" aria-label="学习量由少到多">
      <span>少</span>{[0, 1, 2, 3].map(level => <i key={level} data-level={level} aria-hidden="true" />)}<span>多</span>
    </div>
  </article>;
}

function chartTicks(values: number[]) {
  const target = Math.max(3, ...values) / 3;
  const base = 10 ** Math.floor(Math.log10(target));
  const step = ([1, 2, 5].find(factor => factor * base >= target) ?? 10) * base;
  return [3 * step, 2 * step, step, 0];
}

function RecordChart({ label, ticks, dates, children }: {
  label: string;
  ticks: number[];
  dates: { date: number; position: number }[];
  children: ReactNode;
}) {
  return <figure className="vs-chart" role="img" aria-label={label}>
    <div className="vs-chart-y" aria-hidden="true">
      {ticks.map(tick => <span key={tick}>{tick}</span>)}
    </div>
    <div className="vs-chart-plot">
      <div className="vs-chart-rules" aria-hidden="true">
        {ticks.map((tick, index) => <span key={tick} style={{ top: 100 * index / (ticks.length - 1) + '%' }} />)}
      </div>
      {children}
    </div>
    <div className="vs-chart-x" aria-hidden="true">
      {dates.map(({ date, position }) => <span key={date} data-edge={position === 0 ? 'start' : position === 100 ? 'end' : undefined}
        style={{ left: position + '%' }}>{shortDate.format(date)}</span>)}
    </div>
  </figure>;
}

function GrowthLine({ counts, maximum }: { counts: number[]; maximum: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const data = counts.join(',');
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context) return;
    const values = data.split(',').map(Number);
    function draw() {
      if (!element || !context) return;
      const { width, height } = element.getBoundingClientRect();
      if (!width || !height) return;
      const ratio = window.devicePixelRatio || 1;
      element.width = Math.round(width * ratio);
      element.height = Math.round(height * ratio);
      context.scale(ratio, ratio);
      context.strokeStyle = '#bf5029';
      context.lineWidth = 1.7;
      context.lineJoin = 'round';
      context.beginPath();
      values.forEach((value, index) => {
        const x = 1 + (width - 2) * index / (values.length - 1);
        const y = height - 1 - (height - 2) * value / maximum;
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      });
      context.stroke();
    }
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    draw();
    return () => observer.disconnect();
  }, [data, maximum]);

  return <canvas ref={canvas} className="vs-growth-line" aria-hidden="true" />;
}
