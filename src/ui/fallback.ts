import { AUTHOR, legalHtml } from '../legal';
import type { Assessment } from '../assess';
import type { VehicleConfig } from '../config/vehicle';

const whole = (n: number) => Math.round(n).toLocaleString('en');

/** A picture and the calculated figures, for browsers that cannot draw 3D. */
export function showFallback(root: HTMLElement, base: string, { motor, flight }: Assessment, config: VehicleConfig) {
  const facts: [string, string][] = [
    ['Size', `${config.length.toFixed(1)} m long, ${whole(config.diameter * 1000)} mm wide`],
    ['Motor', `${whole(motor.totalImpulse)} N·s over ${motor.burnTime.toFixed(1)} s`],
  ];
  if (flight.events.apogee !== null) {
    facts.push(['Highest point', `${whole(flight.apogee)} m`], ['Top speed', `${whole(flight.maxSpeed)} m/s`],
      ['Landing', `${flight.landingSpeed.toFixed(1)} m/s under a parachute`]);
  }
  root.innerHTML = `<div class="vslv-fallback">
    <img src="${base}preview.webp" width="1280" height="720" alt="KSLV, a black sounding rocket with green fins, on its launch rail beside a steel truss" />
    <div><h1>KSLV sounding rocket</h1>
    <p>KSLV stands for Kalam Satellite Launch Vehicle. It is dedicated to Dr A. P. J. Abdul Kalam.</p>
      <p>The interactive simulator needs 3D graphics (WebGL 2), which this browser has turned off or does not support. A current version of Chrome, Edge, Firefox or Safari can run it.</p>
      <dl>${facts.map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join('')}</dl>
      <details><summary>© ${AUTHOR}. Legal notice</summary>${legalHtml()}</details></div>
  </div>`;
}
