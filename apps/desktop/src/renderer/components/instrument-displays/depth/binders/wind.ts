import { pad3, rotate, text, wrap360, type Binder } from '../bind';

export const wind: Binder = (svg, d) => {
  rotate(svg, 'arrow', wrap360(d.windDir));
  text(svg, 'value', d.windSpd.toFixed(1));
  text(svg, 'from', `FROM ${pad3(d.windDir)}°`);
};
