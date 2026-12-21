'use strict';

// Each adjacent orbit is shifted half a step. The colour belongs to the
// direction of the ray, so the stagger doesn't produce bands in the spectrum.
const spectrum = [
  '80bdc8','39b8e2','17aceb','10a5ee','209bf0','3b8bf2',
  '586ef1','7b53f0','9e37eb','bf20de','db0bba','e7109d',
  'eb1084','ef136d','f32958','f7464b','f96453','fb785b',
  'fd8a60','ffa068','fcb373','ebbd87','c9bc99','a8bdac'
].map(hex => hex.match(/../g).map(n => parseInt(n,16)));

function orbit(radius, offset, opacity, delay) {
  const dots = spectrum.map((rgb, i) => {
    const radians = (i + offset) * Math.PI / 12;
    const x = 156 + radius * Math.sin(radians);
    const y = 156 - radius * Math.cos(radians);
    const next = spectrum[(i + 1) % spectrum.length];
    const color = rgb.map((v,k) => Math.round(v + offset * (next[k]-v))).join(',');
    return `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${(radius/20).toFixed(2)}" fill="rgb(${color})"/>`;
  });
  return `<g class="pid-orbit" opacity="${opacity}" style="animation-delay:${delay}ms">${dots.join('')}</g>`;
}

module.exports = function identityMark() {
  return `<svg xmlns="http://www.w3.org/2000/svg" class="identity-mark" viewBox="0 0 312 312" width="312" height="312" role="img" aria-hidden="true" focusable="false">
    <style>
      @keyframes pid-settle {from{transform:rotate(-18deg)}to{transform:rotate(0)}}
      @keyframes pid-bloom {from{transform:scale(.73);opacity:0}to{transform:scale(1)}}
      @media (prefers-reduced-motion:no-preference){
        svg.identity-mark .pid-rays,svg.identity-mark .pid-orbit,svg.identity-mark .pid-symbol{
          transform-box:view-box;transform-origin:50% 50%;
        }
        svg.identity-mark .pid-rays{animation:pid-settle 1.95s cubic-bezier(.22,.64,.19,1) backwards}
        svg.identity-mark .pid-orbit{animation:pid-bloom 1.3s cubic-bezier(.18,.75,.23,1) backwards}
        svg.identity-mark .pid-symbol{animation:pid-bloom .9s cubic-bezier(.18,.75,.23,1) backwards}
      }
    </style>
    <g class="pid-rays">
      ${orbit(145, .5, 1, 30)}
      ${orbit(128, 0, .94, 120)}
      ${orbit(114, .5, .87, 210)}
      ${orbit(101, 0, .78, 300)}
    </g>
    <g class="pid-symbol">
      <path fill="var(--id-ink,#000)" transform="translate(120 123.6) scale(2.4)" d="M5 6H11L6 21H0ZM16 0H22L13 27H7ZM24 3H30L23 24H17Z"/>
    </g>
  </svg>`;
};
