import { pad3, rotate, show, text, wrap360, type Binder } from '../bind';

const BAKED_HDG = 238;

export const heading: Binder = (svg, d) => {
  const turn = BAKED_HDG - wrap360(d.hdg);
  rotate(svg, 'card', turn);
  for (const el of Array.from(svg.querySelectorAll<SVGElement>('[data-bind="card-letter"]'))) {
    el.setAttribute('transform', `rotate(${(-turn).toFixed(2)} ${el.getAttribute('x')} ${el.getAttribute('y')})`);
  }
  rotate(svg, 'bug', wrap360(d.wpBrg - d.hdg));
  show(svg, 'bug-mark', d.wpDist !== null);
  text(svg, 'value', pad3(d.hdg));
};
