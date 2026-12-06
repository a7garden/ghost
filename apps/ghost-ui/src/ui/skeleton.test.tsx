import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SkeletonChat, SkeletonDetail, SkeletonRegion, SkeletonRows, SkeletonText } from './skeleton';

const waiting: [string, string, ReactElement][] = [
  ['text', '문서를 불러오는 중…', createElement(SkeletonText, { label: '문서를 불러오는 중…' })],
  ['rows', '금고를 불러오는 중…', createElement(SkeletonRows, { label: '금고를 불러오는 중…', rows: 2 })],
  ['chat', '대화 기록을 읽는 중', createElement(SkeletonChat, { label: '대화 기록을 읽는 중' })],
  ['detail', '맡긴 일을 읽는 중…', createElement(SkeletonDetail, { label: '맡긴 일을 읽는 중…' })],
  ['assembled', 'QR 코드를 만드는 중…', createElement(SkeletonRegion, { label: 'QR 코드를 만드는 중…' }, createElement('div'))],
];

describe('skeleton', () => {
  it.each(waiting)('%s is one busy status whose whole text is what is being read', (_name, label, node) => {
    const markup = renderToStaticMarkup(node);
    expect(markup.match(/role="status"/g)).toHaveLength(1);
    expect(markup).toContain('aria-busy="true"');
    expect(markup.replace(/<[^>]+>/g, '')).toBe(label);
  });
});
