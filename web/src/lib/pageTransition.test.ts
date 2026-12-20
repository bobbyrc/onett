// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { transitionTarget } from './pageTransition';

const here = { origin: window.location.origin, pathname: '/' } as Location;
const click = (html: string, over: Partial<MouseEvent> = {}) => {
  document.body.innerHTML = html;
  const target = document.querySelector('[data-t]') ?? document.querySelector('a') ?? document.body;
  return transitionTarget({ button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false, target, ...over }, here);
};

describe('transitionTarget', () => {
  it('takes a plain click on a link to another page, from inside the link too', () => {
    expect(click('<a href="/tasks/t1?x=1#runs"><span data-t>Open</span></a>')).toBe('/tasks/t1?x=1#runs');
  });
  it('leaves filters and anchors on the same page alone', () => {
    expect(click('<a href="/?need=a1">Row</a>')).toBeNull();
    expect(click('<a href="#main">Skip</a>')).toBeNull();
  });
  it('leaves new tabs, downloads, other sites, the API and modified clicks to the browser', () => {
    expect(click('<a href="/tasks/t1" target="_blank">x</a>')).toBeNull();
    expect(click('<a href="/tasks/t1" download>x</a>')).toBeNull();
    expect(click('<a href="https://github.com/o/r/pull/1">x</a>')).toBeNull();
    expect(click('<a href="/api/v1/runs/r1/log">x</a>')).toBeNull();
    expect(click('<a href="/tasks/t1">x</a>', { metaKey: true })).toBeNull();
    expect(click('<a href="/tasks/t1">x</a>', { button: 1 })).toBeNull();
    expect(click('<a href="/tasks/t1">x</a>', { defaultPrevented: true })).toBeNull();
    expect(click('<button data-t>x</button>')).toBeNull();
  });
});
