/* Pure product illustrations. Geometry and label print are generated locally.
 * The host owns the still, accessible controls, caption and motion timeline.
 * No animation loop. A pose is drawn only on request, resize or restoration.
 */
(function () {
  'use strict';

  const tau = Math.PI * 2, degree = Math.PI / 180;
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const finite = (value, fallback) => Number.isFinite(value) ? value : fallback;
  const vertex = [
    'attribute vec3 point, normal;',
    'attribute vec2 uv;',
    'attribute vec4 surface;',
    'uniform vec4 rotation;',
    'uniform mediump vec2 scale;',
    'varying mediump vec3 n, p;',
    'varying mediump vec4 material;',
    'varying mediump vec2 tex;',
    'vec3 orient(vec3 v){',
    '  vec2 h=vec2(dot(v.xz,rotation.xy),dot(v.xz,vec2(-rotation.y,rotation.x)));',
    '  return vec3(h.x,v.y*rotation.z-h.y*rotation.w,v.y*rotation.w+h.y*rotation.z);',
    '}',
    'void main(){',
    '  n=orient(normal); p=orient(point); tex=uv; material=surface;',
    '  gl_Position=vec4(p.xy*scale,-p.z*.2,1.-.046*p.z);',
    '}'
  ].join('\n');

  // View-space softboxes, edge flags and overhead light are stationary while
  // the object moves. Different materials sample a different reflection width.
  const fragment = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH',
    'precision highp float;',
    '#else',
    'precision mediump float;',
    '#endif',
    'varying mediump vec3 n, p;',
    'varying mediump vec4 material;',
    'varying mediump vec2 tex;',
    'uniform sampler2D print;',
    'uniform mediump vec2 scale;',
    'float band(float x,float a,float w,float b){return 1.-smoothstep(w,w+b,abs(x-a));}',
    'float noise(vec2 x){',
    '  vec3 t=fract(vec3(x.xyx)*vec3(.1031,.103,.0973));',
    '  t+=dot(t,t.yzx+33.33);return fract((t.x+t.y)*t.z)-.5;',
    '}',
    'void main(){',
    '  vec3 N=normalize(n), V=normalize(vec3(0.,0.,21.739)-p);',
    '  float type=floor(material.a+.5);',
    '  vec3 base=material.rgb;',
    '  if(type==9.){',
    '    if(dot(V,N)<0.)discard;',
    '    vec2 d=abs(tex);',
    '    float r=mix(length(d),pow(dot(d*d,d*d),.25),base.r);',
    // The viewer can be wider or narrower than the object. Only the
    // ground fades, never the product itself, before the viewport edge.
    '    vec2 ndc=abs(p.xy*scale/(1.-.046*p.z));',
    '    float edge=1.-smoothstep(.855,.998,max(ndc.x,ndc.y));',
    '    float penumbra=.23*(1.-smoothstep(.71,1.62,r));',
    '    float contact=.49*(1.-smoothstep(.74,1.09,r));',
    '    gl_FragColor=vec4(.008,.013,.024,edge*(penumbra+contact));return;',
    '  }',
    '  float nv=clamp(dot(N,V),0.,1.);',
    '  float rim=pow(1.-nv,3.);',
    '  vec3 R=reflect(-V,N);',
    '  float spec=R.x*.54+N.x*.46;',
    '  float x=N.x-.09*N.y+.035*p.y;',
    '  float key=dot(N,vec3(-.57,.67,.47));',
    '  float diffuse=.761+.225*key+.058*N.z-.054*N.x+.042*p.y-.023*p.x;',
    '  float grain=noise(gl_FragCoord.xy);',
    '  float strips=band(x,-.53,.086,.055)+.78*band(x,.773,.04,.037);',
    '  float fade=.67+.33*R.y;',
    '  float light=strips*fade+.36*band(x,-.26,.01,.026)+.15*band(x,.49,.01,.036);',
    '  float top=smoothstep(.39,.95,N.y)*(.42+.39*spec+.17*p.x-.12*p.z);',
    '  float soft=band(x,-.36,.02,.53)*.65+band(x,.77,.02,.23)*.32;',
    '  float alpha=1.;',
    '  vec3 color=base*diffuse;',
    '  if(type==1.){', // Coated paper
    '    float coverage=texture2D(print,tex,-.19).a;',
    '    float ink=mix(coverage,smoothstep(.06,.94,coverage),.44);',
    '    vec3 lettering=base.r<.5?vec3(.97,.975,1.):vec3(.093,.095,.105);',
    '    color=mix(base,lettering,ink)*diffuse;',
    '    float foil=soft*(.89+.34*p.y);',
    '    color+=foil*.079+rim*.117+grain*.011;',
    '    color+=.013*light+.012*band(x,-.92,.02,.06);',
    '  }else if(type==2.){', // Polished crimp
    '    float metal=.069+.055*R.y+.13*soft+.017*grain;',
    '    metal+=light*1.28+top*.91+rim*.64+.28*band(x,-.9,.02,.06);',
    '    metal+=.09*band(x,.53,.09,.09)+.48*band(x,.9,.009,.02);',
    '    metal+=.24*band(x,-.68,.004,.014)+.36*band(R.y,.59,.018,.064);',
    '    color=vec3(.967,.981,1.)*metal;',
    '  }else if(type==3.||type==4.){', // Smooth and knurled lids
    '    float ribs=type==4.?sin(tex.x*754.):0.;',
    '    color+=vec3(.955,.965,1.)*(top*.37+.165*soft+.32*rim+.066*light+.024*grain);',
    '    if(type==3.){',
    '      float gloss=.19*band(x,-.57,.02,.068)+.15*band(x,.79,.017,.048);',
    '      color+=vec3(.96,.974,1.)*(gloss+.12*band(x,-.84,.008,.029))*fade;',
    '    }',
    '    color+=ribs*(.028+.058*soft);',
    '  }else if(type==5.){', // Powder
    '    float g=noise(floor(tex*vec2(750.,88.)));',
    '    color=base*(.71+.27*key+.12*grain+.16*g+.038*sin(tex.x*110.));',
    '  }else if(type==6.||type==7.){', // Clear and frosted surfaces
    '    if(dot(N,V)<0.)discard;',
    '    float e=1.-nv;',
    '    float reflection=light+.58*band(x,-.87,.01,.017)+.31*top;',
    '    reflection+=.36*band(x,.638,.006,.013)+.26*band(R.y,.68,.014,.05);',
    '    float edge=smoothstep(.36,.81,e);',
    '    float wall=band(e,.585,.028,.103)+.65*band(e,.86,.027,.052);',
    '    color=mix(vec3(.79,.832,.89),vec3(.095,.135,.191),.84*wall+.1*edge);',
    '    color+=reflection+rim*.44+R.y*.19;',
    '    alpha=(type==6.?.085:.18)+.39*edge+.38*wall+.38*reflection+.195*abs(R.y);',
    '    if(type==7.)alpha*=.83;',
    '  }else if(type==8.){', // Woven fabric
    '    color+=.096*soft+.11*rim+.064*grain+.017*sin(tex.y*940.);',
    '  }else if(type==10.||type==11.){', // Satin pearl barrel and raised actuator
    // Convert the unwrapped circumference and profile height to the same
    // units as the dial bezel below. Only the aperture discards fragments.
    '    vec2 barrel=vec2((tex.x-.25)*.8513716,.272-1.192*tex.y);',
    '    if(type==10.){',
    '      vec2 q=abs(barrel-vec2(.069,-.68))-vec2(.021,.065);',
    '      if(length(max(q,vec2(0.)))<.012)discard;',
    '    }',
    '    vec2 markUV=vec2(barrel.x,-barrel.y-.22)*5.+.5;',
    '    float ink=type==10.?texture2D(print,clamp(markUV,0.,1.),-.18).a:0.;',
    '    float pearl=.827+.087*key-.022*N.x+.017*grain;',
    '    pearl+=.106*band(x,-.48,.037,.43)+.069*band(x,.82,.031,.27);',
    '    pearl+=.077*band(x,-.72,.014,.28)+.036*light+.087*top+.07*rim;',
    '    pearl-=.145*smoothstep(.84,1.,abs(N.x))+.065*band(x,.43,.075,.46);',
    '    pearl+=.114*smoothstep(.35,.87,N.y);',
    '    color=mix(base*pearl,vec3(.05,.052,.065),smoothstep(.045,.955,ink));',
    '  }else if(type==12.){', // Turned stainless steel
    '    float value=.675+.089*key+.034*grain+.09*R.y+.11*rim;',
    '    value+=.32*band(x,-.46,.03,.58)+.26*band(x,.74,.08,.28);',
    '    value+=.125*strips+.18*top-.076*band(x,.18,.04,.33);',
    '    color=vec3(1.,.993,.984)*value;',
    '  }else if(type==13.){', // Recessed dial, behind the acrylic lens
    '    float side=1.-smoothstep(.023,.04,abs(.85137*(tex.x-.25)-.069));',
    '    color=base*(.79+.13*side+.085*soft+.023*grain);',
    '  }else if(type==15.){', // Polished acrylic cap
    '    if(dot(N,V)<0.)discard;',
    '    float edge=1.-nv;',
    '    float glints=.54*light+.52*band(x,-.7,.005,.04)+.51*band(x,.77,.004,.033);',
    '    glints+=.71*band(R.y,.48,.01,.21)+.34*top;',
    '    float flags=band(edge,.51,.021,.104)+.89*band(edge,.81,.013,.061);',
    '    color=mix(vec3(.90,.915,.948),vec3(.079,.089,.115),flags);',
    '    color+=glints+.26*rim+.102*R.y;',
    '    alpha=.075+.28*edge+.542*flags+.57*glints+.2*abs(R.y);',
    '  }else if(type==14.){', // Etched glass with ink printed directly on the outside
    // The profile carries the print bounds and the height of its solid foot.
    // Cull the rear wall: the frosted front diffuses its reflection and ink.
    '    if(dot(N,V)<0.)discard;',
    '    float y=1.-tex.y, heel=y/base.b;',
    '    float labelY=(tex.y-base.r)/(base.g-base.r);',
    '    float ink=texture2D(print,vec2(tex.x,clamp(labelY,0.,1.)),-.19).a;',
    '    ink=mix(ink,smoothstep(.06,.94,ink),.48);',
    // Refraction at a soda-lime glass/air interface, IOR 1.51. Diffuse
    // transmission stays strongest in the center, above the thick heel.
    '    vec3 T=refract(-V,N,.66225);',
    '    float path=1./max(.65,-dot(N,T));',
    '    float wall=smoothstep(.27,.68,1.-nv);',
    '    float foot=1.-smoothstep(.82,1.36,heel);',
    '    float fresnel=.041+.959*pow(1.-nv,5.);',
    '    alpha=1.-exp(-path*(1.52-.18*foot+.6*wall));',
    '    alpha=mix(alpha,1.,fresnel);',
    '    float keybox=band(x,-.51,.015,.45)+.62*band(x,.46,.026,.44);',
    '    float flag=band(x,-.82,.012,.21)+.95*band(x,.82,.016,.23);',
    '    float shoulder=smoothstep(.025,.175,1.-y);',
    '    float bounce=.085*keybox-.118*flag-.21*(1.-shoulder);',
    '    bounce+=.046*soft+.024*N.y-.023*N.x+.023*grain;',
    '    vec3 satin=vec3(.754,.758,.774)+bounce;',
    '    satin+=.042*strips+.123*band(R.y,.51,.01,.35)+.04*rim;',
    // The interior floor bends into the wall. Tilt shifts its reflected
    // horizon while the outside profile and contact point stay put.
    '    float arc=heel+.32*T.y+.12*nv;',
    '    float caustic=band(arc,.98,.043,.30)+.72*band(arc,.31,.017,.12);',
    '    float line=band(arc,.66,.032,.16)+.55*band(arc,1.29,.02,.26);',
    '    satin+=.052*caustic-.067*line+.022*foot;',
    '    satin+=.208*band(abs(N.x),.908,.005,.027)+.055*band(abs(x),.72,.002,.048);',
    '    satin-=.187*smoothstep(.68,1.,1.-nv);',
    // Refracted highlights in the polished foot below the etching.
    '    float clean=1.-smoothstep(.48,.66,heel);',
    '    float lens=.116*light+.123*band(R.y,-.57,.08,.25)-.146*band(abs(x),.62,.04,.096);',
    '    satin+=clean*(vec3(-.059,-.034,-.006)+lens);',
    '    color=mix(satin,vec3(.076,.081,.094)*diffuse+.017*soft,ink);',
    '    alpha=mix(alpha,1.,ink);',
    '  }else{',
    '    color+=.046*soft+.031*light+.068*top+.075*rim+grain*.009;',
    '  }',
    // A dark flag opposite the key preserves the edge of white packaging
    // and the spray nozzle when the stage behind them is also white.
    '  if((type==0.||type==1.)&&base.r>.91){',
    '    float flag=.106*band(x,-.925,.017,.128)+.045*smoothstep(.84,1.,abs(N.x));',
    '    color*=1.-flag;',
    '    color-=max(color-.903,vec3(0.))*.68;',
    '  }',
    '  color-=max(color-.919,vec3(0.))*.51;',
    '  gl_FragColor=vec4(color,clamp(alpha,0.,1.));',
    '}'
  ].join('\n');

  const accessories = {
    'insulin-syringes':'syringe', 'alcohol-prep-pads':'box',
    'vial-organizer':'organizer', 'insulated-travel-pouch':'pouch',
    'portable-peptide-fridge':'fridge', 'sharps-container':'container',
    'silicone-vial-caps':'covers'
  };
  const printHeights = {vial:631,stack:631,jar:272,bottle:588,spray:856,box:800,pen:512};
  const stacks = ['semax-selank-pinealon','cjc-1295-ipamorelin-sermorelin','bpc-157-tb-500-kpv',
    'nad-mots-c-tesamorelin','dsip-epitalon-selank'];

  function product(options) {
    let id = String(options.id || '').toLowerCase();
    // The format picker uses encoded names while public routes use slugs.
    if (id.startsWith('format-')) id=id.replace(/%[\da-f]{2}/g,'-').replace(/[^a-z0-9]+/g,'-').replace(/-$/,'');
    const name = String(options.name || '').trim();
    const selected = String(options.size || '').trim();
    const size = selected.split(' / ')[0].replace(/(\d)(mcg|mg|iu|ml)\b/gi,
      (_, n, unit) => n + ' ' + ({iu:'IU',ml:'mL'}[unit.toLowerCase()] || unit.toLowerCase()));
    let kind = accessories[id] || options.kind;
    if (/ \/ 1 Stack$/.test(selected) || stacks.includes(id.replace(/^format-products-/,''))) kind = 'stack';
    if (!/^(vial|stack|jar|bottle|pen|box|spray|syringe|organizer|pouch|container|covers|fridge)$/.test(kind)) {
      if (/nasal-spray$/.test(id) || / \/ \d+ Sprays?$/.test(selected)) kind = 'spray';
      else if (/ghk-cu-face-cream/.test(id) || / \/ \d+ Jars?$/.test(selected)) kind = 'jar';
      else if (/pen-tips/.test(id) || /^pen tips\b/i.test(name)) kind = 'box';
      else if (/-pen$/.test(id) || / \/ \d+ Pens?$/.test(selected)) kind = 'pen';
      else if (/-capsules$|l-carnitine$|b12-cobalamin$/.test(id) || / \/ \d+ Bottles?$/.test(selected)) kind = 'bottle';
      else kind = 'vial';
    }
    const names = name.split(' + '), sizes = size ? size.split(' + ') : ['','',''];
    if (kind === 'stack' && (names.length !== 3 || sizes.length !== 3)) kind = 'vial';
    return {kind, id, name, size, names, sizes};
  }

  // Each row is the unwrapped circumference. The texture seam sits on the
  // left side. The front and back are centered at 1/4 and 3/4 respectively.
  function labelTexture(model, density) {
    const {kind, names, sizes, name, size} = model;
    const dark = kind === 'vial' || kind === 'stack';
    const flat = kind === 'box';
    const pen = kind === 'pen';
    const rows = kind === 'stack' ? 4 : 1;
    const canvas = document.createElement('canvas');
    // Only the inked area of the pen needs a texture, not the full barrel.
    canvas.width = (pen ? 512 : 2048) * density;
    canvas.height = rows * 512 * density;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error('Canvas labels are unavailable');
    const font = (weight, px) => { ctx.font = weight + ' ' + px + 'px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, "Liberation Sans", sans-serif'; };
    function mark(cx, cy, w) {
      ctx.save();
      ctx.translate(cx - w / 2, cy - .45 * w);
      ctx.scale(w / 30, w / 30);
      for (const coords of [[5,6,11,6,6,21,0,21],[16,0,22,0,13,27,7,27],[24,3,30,3,23,24,17,24]]) {
        ctx.beginPath();
        ctx.moveTo(coords[0],coords[1]);
        for (let i=2;i<8;i+=2) ctx.lineTo(coords[i],coords[i+1]);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
    function lines(text, weight, px, width, maxLines) {
      const words = text.split(/ (?!mc?g\b|mL\b|IU\b|DAC\b)/i);
      let out;
      do {
        font(weight, px);
        out = [];
        for (const word of words) {
          const next = out[out.length-1] + ' ' + word;
          if (out.length && ctx.measureText(next).width <= width) out[out.length-1] = next;
          else out.push(word);
        }
        if (out.length <= maxLines && out.every(t => ctx.measureText(t).width <= width)) break;
        px *= .94;
      } while (px > 12);
      return {out, px, weight, width};
    }
    // Package print describes one item only. Keep the full pack string and
    // the catalog name intact for the picker, accessibility and checkout.
    function familyLabel(title,amount,h) {
      const spray = kind === 'spray';
      const brand = spray ? 'NeuroMist' : 'BioCaps';
      const compound = title.replace(/\s+(?:nasal spray|capsules?)$/i,'');
      const strength = (spray ? amount.split('(')[0] : amount
        .replace(/^(\d+)\s+caps(?:ules)?\s*\(?/i,'$1 Caps ')
        .replace(/\s*(?:each|\/capsule)\)?$/i,''))
        .replace(/(\d)\s*(mc?g)\b/gi,(_,n,u)=>n+u.toLowerCase()).trim();
      const left=238, width=548;
      const heading=lines(brand,600,spray?104:110,width,1);
      const second=lines(compound,400,56,width,1);
      const third=lines(strength,400,56,width,1);
      const detail=Math.min(second.px,third.px);
      mark(left+47,h*.196,94);
      font(600,heading.px);
      ctx.fillText(brand,left,h*.566,width);
      font(400,detail);
      ctx.fillText(compound,left,h*.728,width);
      ctx.fillText(strength,left,h*.85,width);
      mark(1536,h*.5,96);
    }
    function row(index, title, amount) {
      // The drawing units follow the aspect ratio of the physical print area.
      const h = printHeights[kind];
      if (!h) return;
      const jar = kind === 'jar';
      const snap = jar && /(?:snap|hydraveil)[\s-]*[8⁸]/i.test(title + ' ' + model.id);
      ctx.setTransform(density,0,0,512*density/h,0,512*density*index);
      ctx.fillStyle = '#fff';
      if (pen) return mark(256,256,272);
      if (kind==='spray' || (kind==='bottle' && (/-capsules$/.test(model.id) ||
          /\bcapsules?$/i.test(title) || /^\d+\s+caps(?:ules)?\b/i.test(amount)))) {
        familyLabel(title,amount,h);
        return;
      }
      const left = flat ? 245 : 216;
      if (!dark) {
        const logo = Math.min(h*.152,76);
        mark(left+logo*.5,h*.14+logo*.33,logo);
      }
      const titleText = jar ? lines('HydraVeil',600,h*.242,540,1)
        : lines(title,600,dark ? 90 : Math.min(80,h*.168),dark ? 458 : flat ? 477 : 585,2);
      const qtyText = lines(amount,400,Math.min(titleText.px*.77,h*.11,57),flat ? 477 : 570,2);
      const total = titleText.px*titleText.out.length + qtyText.px*qtyText.out.length;
      const ratio = Math.min(1,h*(dark ? .57 : .47)/total);
      let y = (dark ? .866 : .88)*h;
      for (const block of [qtyText,titleText]) {
        font(block.weight,block.px*ratio);
        for (const line of block.out.reverse()) {
          ctx.fillText(line,left,y,block.width);
          if (snap && block === titleText) {
            const px = block.px*ratio;
            const x = left + ctx.measureText(line).width + px*.04;
            font(600,px*.56);
            ctx.fillText('8',x,y-px*.39);
          }
          y -= 1.075*block.px*ratio;
        }
        y -= h*.039;
      }
      if (dark) {
        mark(758,h*.672,85);
        font(400,26);
        ctx.textAlign='center';
        ctx.fillText('research use only',1536,h*.87);
        ctx.textAlign='left';
      }
      mark(1536,h*.5,Math.min(96,h*.26));
      if (flat) mark(1024,h*.5,h*.167);
    }
    if (rows === 1) row(0,name,size);
    else names.forEach((title,i) => row(i,title,sizes[i]));
    return canvas;
  }

  const white=[.935,.94,.95,0], black=[.055,.057,.064,0];
  const paper=[.943,.946,.955,1], matte=[.078,.079,.087,1];
  const metal=[0,0,0,2], lid=[.039,.04,.049,3], ribs=[.037,.038,.045,4];
  const powder=[.966,.953,.939,5], copper=[.056,.428,.857,5];
  const glass=[0,0,0,6], frosted=[0,0,0,7], fabric=[.073,.075,.081,8];
  const gray=[.28,.295,.31,0], light=[.72,.735,.75,0];

  function geometry(model) {
    const {kind,id} = model;
    const groups = [];
    let batch, labelRow=0, dx=0, dz=0;
    // Profiles and beveled panels share an indexed buffer. Split at 16-bit
    // index boundaries so that WebGL 1 never needs an extension.
    function grid(material,nx,ny,emit) {
      const layer = material[3]===9 ? 1 : material === glass || material === frosted || material[3]===15 ? 2 : 0;
      batch = groups.find(g => g.layer === layer && g.vertices.length/12 + (nx+1)*(ny+1) < 65535);
      if (!batch) { batch = {layer, clear:layer!==0, vertices:[],indices:[]}; groups.push(batch); }
      let k = batch.vertices.length/12;
      for (let j=0;j<=ny;j++) for (let i=0;i<=nx;i++) {
        const [x,y,z,nx0,ny0,nz0,u,v] = emit(i,j);
        const t = material[3] === 1 && kind === 'stack' ? (v+labelRow)/4 : v;
        batch.vertices.push(x+dx,y,z+dz,nx0,ny0,nz0,u,t,...material);
        if (i<nx && j<ny) batch.indices.push(k,k+1,k+nx+1,k+nx+1,k+1,k+nx+2);
        k++;
      }
    }

    // Revolve a profile of [height, radius] samples about the vertical axis.
    // A third value marks a sharp edge, keeping the adjacent normals separate.
    function turn(material, path, segments=128) {
      const first = path[0][0], span = path[path.length-1][0] - first || 1;
      const slope = path.slice(1).map(([y,r],i) => Math.atan2(path[i][1]-r,y-path[i][0]));
      const rows = [];
      path.forEach(([y,r,edge],i) => {
        if (!i) rows.push([y,r,slope[0]]);
        else if (i===slope.length) rows.push([y,r,slope[i-1]]);
        else if (edge) rows.push([y,r,slope[i-1]],[y,r,slope[i]]);
        else rows.push([y,r,(slope[i-1]+slope[i])*.5]);
      });
      grid(material,segments,rows.length-1,(i,j) => {
        const [y,r,angle] = rows[j], u = i/segments;
        const a = (u-.25)*tau, x = Math.sin(a), z = Math.cos(a);
        return [x*r,y,z*r,x*Math.cos(angle),Math.sin(angle),z*Math.cos(angle),u,1-(y-first)/span];
      });
    }
    function disc(material,lo,hi,r,b=.008,segments=128) {
      const s = Math.min(b,(hi-lo)*.48,r*.45);
      turn(material,[[lo,0],[lo,r-s,1],[lo+s*.3,r-s*.3],[lo+s,r],[hi-s,r],
        [hi-s*.3,r-s*.3],[hi,r-s,1],[hi,0]],segments);
    }
    function offset(x,z,build) {
      dx+=x; dz+=z; build(); dx-=x; dz-=z;
    }

    // Project the border vertices of each face onto a rounded cuboid.
    function panel(material,x,y,z,w,h,d,bevel,printed) {
      const half=[w/2,h/2,d/2], b=Math.min(...half.map(v=>v*.95),bevel);
      const samples=half.map(a=>[-a,-a+b*.42,-a+b,a-b,a-b*.42,a]);
      for (let axis=0;axis<3;axis++) for (const side of [-1,1]) {
        const a=(axis+1)%3, c=(axis+2)%3;
        const label = printed && axis!==1;
        grid(label ? paper : material,5,5,(i,j) => {
          const p=[];
          p[axis]=side*half[axis]; p[a]=samples[a][i]; p[c]=samples[c][j];
          const core=p.map((v,k)=>clamp(v,-half[k]+b,half[k]-b));
          const normal=p.map((v,k)=>v-core[k]);
          const len=Math.hypot(...normal);
          const n=normal.map(v=>v/len);
          const xyz=core.map((v,k)=>v+b*n[k]);
          const u = !label ? i/5 : axis===0 ? .5-side*xyz[2]*printHeights[kind]/h/2048
            : (side===1 ? .25 : .75)+side*.31*xyz[0]/w;
          return [xyz[0]+x,xyz[1]+y,xyz[2]+z,...n,u,.5-xyz[1]/h];
        });
      }
    }

    function vial() {
      const water=/^(bac-3|bac-10|bacteriostatic-water)$/.test(id);
      // Two concentric heel rings and an inner wall catch different reflections.
      turn(glass,[[-.996,0],[-.996,.399],[-.99,.433],[-.978,.45],[-.953,.462],[-.926,.465],
        [.253,.465],[.305,.46],[.346,.446],[.38,.423],[.441,.33],[.462,.308],[.48,.301],[.559,.301]]);
      turn(glass,[[-.958,.374],[-.95,.411],[-.92,.43],[-.885,.44],[.249,.44],
        [.303,.435],[.348,.407],[.408,.31],[.447,.28],[.551,.28]]);
      disc(glass,-.994,-.94,.446,.026);
      disc(glass,.478,.55,.292,.015);
      disc(gray,.484,.616,.238,.012);
      if (water) {
        disc(glass,-.913,.084,.435,.02);
      } else {
        // Slightly irregular granular surface, held inside the glass wall.
        const material = id==='ghk-cu'||id==='glow' ? copper : powder;
        grid(material,144,22,(i,j) => {
          const u=i/144, a=(u-.25)*tau, t=Math.min(1,(22-j)/16);
          const x=Math.sin(a),z=Math.cos(a),r=(.433-.015*Math.max(0,1-j/2))*t;
          const rise=(.014*Math.sin(a*7+2*t)+.024*Math.sin(a*3+4*t)+.005*Math.cos(a*26))*t;
          const y=-.91+Math.min(1,j/6)*(.153+.102*(1-t*t)+rise);
          return [x*r,y,z*r,x*t,j<6?-.07:1,z*t,u,j/22];
        });
      }
      turn(matte,[[-.596,.469],[.31,.469]]);
      disc(metal,.548,.761,.388,.038);
      disc(metal,.547,.565,.371,.006);
      disc(black,.746,.786,.394,.006);
      turn(lid,[[.77,0],[.77,.415,1],[.776,.426],[.791,.43],[.904,.43],
        [.93,.425],[.973,.391],[.986,.376],[.991,.362],[.991,0]]);
    }

    function bottle() {
      const spray=kind==='spray', jar=kind==='jar';
      const r=jar ? 1.15 : spray ? .247 : .636;
      const shoulder=jar ? .091 : spray ? -.19 : .296;
      const neck=spray ? -.037 : shoulder+.224;
      const foot=spray ? .074 : jar ? .103 : .111;
      const wall=[(neck-shoulder)/(neck+1),(neck+.864)/(neck+1),foot/(neck+1),14];
      if(spray)turn(wall,[[-1,0],[-1,.201,1],[-.998,.219],[-.991,.235],[-.978,.244],[-.96,r],
        [-.91,r],[shoulder,r],[-.165,r],[-.136,.244],[-.11,.234],[-.084,.214],
        [-.063,.188],[-.053,.165],[-.047,.16],[neck,.16],[neck,0]]);
      else turn(wall,[[-1,0],[-1,r-.117,1],[-.999,r-.055],[-.992,r-.023],[-.976,r-.006],[-.95,r],
        [-.896,r],[shoulder-.05,r],[shoulder,r],[shoulder+.058,r-.007],[shoulder+.104,r-.038],
        [shoulder+.139,r-.1],[shoulder+.16,r-.126],[neck,r-.126],[neck,0]]);
      if (jar) {
        disc(black,.155,.196,1.103,.018);
        disc([0,0,0,12],.192,.288,1.11,.009);
        disc(lid,.274,.768,1.145,.044);
      } else if (spray) {
        // Match the stepped white actuator and finger flange of the hand shot.
        disc(white,-.043,.188,.196,.011);
        disc(white,.187,.294,.168,.008);
        disc(white,.293,.415,.152,.009);
        disc(white,.414,.452,.293,.016);
        turn(white,[[.448,.101],[.467,.096],[.507,.092],[.955,.05],
          [.976,.049],[.987,.042],[.99,.017,1],[.983,.013]]);
        disc(gray,.971,.983,.014,.002);
      } else {
        disc([0,0,0,12],.451,.501,.508,.008);
        disc(lid,.499,.595,.53,.014);
        disc(ribs,.577,.947,.55,.018,384);
        disc(lid,.908,.99,.55,.034);
      }
    }

    function carton() {
      const w=1.55, h=1.94, d=.87;
      panel(white,0,0,0,w,h,d,.012,true);
      panel(gray,0,-h*.435,0,w+.006,.008,d+.007,.003);
    }

    // Pearl shell, transparent crown cap and an unnumbered recessed dial.
    // Heights follow the source pen, normalized to a two-unit model.
    function pen() {
      const shell=[.996,.993,1,10], pearl=[.996,.993,1,11];
      const steel=[.68,.68,.693,12], liner=[.89,.888,.863,13], acrylic=[0,0,0,15];
      const r=.1355;
      disc(pearl,-1,-.918,.109,.006);
      disc(shell,-.92,.272,r,.005);
      disc(gray,.271,.276,r-.001,.001);
      disc(steel,.275,.307,r,.002);
      disc(gray,.306,.311,r-.001,.001);
      disc(pearl,.31,.66,r,.005);

      // Sweep a rounded rectangle around the cylindrical wall, using travel
      // along the circumference (not a flat tangent) for constant lip depth.
      function surround(material,center,y0,halfW,halfH,profile){
        const steps=16;
        const segments=4*(steps+1);
        grid(material,segments,profile.length-1,(i,j)=>{
          const corner=Math.floor(i/(steps+1))%4;
          const a=(corner+(i%(steps+1))/steps)*tau/4;
          const [round,radius,lean]=profile[j], c=Math.cos(a), s=Math.sin(a);
          const angle=(center+((corner===0 || corner===3 ? halfW : -halfW)+c*round))/r;
          const y=y0+(corner<2 ? halfH : -halfH)+s*round;
          const X=Math.sin(angle),Z=Math.cos(angle),face=Math.cos(lean),edge=Math.sin(lean);
          return [X*radius,y,Z*radius,X*face+Z*c*edge,s*edge,Z*face-X*c*edge,i/segments,j/(profile.length-1)];
        });
      }

      // The pill-shaped actuator rises slightly above the barrel, with a
      // narrow, recessed gasket and a rounded edge catching the key light.
      surround([.69,.684,.68,0],0,.495,0,.081,[[.058,.135,1.1],[.054,.136,1.1],[.053,.136,0]]);
      const keycap=[.969,.969,.983,11];
      surround(keycap,0,.495,0,.081,[[.054,.1354,1.5],[.053,.139,1.2],[.051,.141,.72],[.049,.142,.22]]);
      grid(keycap,40,1,(i,j)=>{
        const a=Math.PI*(i/40-.5), angle=.049*Math.sin(a)/r;
        const s=Math.sin(angle),c=Math.cos(angle), y=.495+(j*2-1)*(.081+.049*Math.cos(a));
        return [s*.142,y,c*.142,s,0,c,i/40,j];
      });

      // Cutaway and inset lens. All details turn with the sleeve.
      surround(pearl,.069,-.68,.021,.065,[[.016,r+.0004,0],[.012,r+.0005,-.57],[.009,.133,-1.1],[.009,.123,-1.5]]);
      surround(steel,.069,-.68,.021,.065,[[.01,.124,-1.24],[.008,.122,-.85],[.007,.121,-.28]]);
      disc(liner,-.784,-.574,.119,.005);
      for(let i=-3;i<=3;i++){
        const a=.069/r+i*.048,h=i%3===0?.032:.018;
        turnMark(a,-.619,.1194,h);
      }
      function turnMark(a,y,rad,h){
        grid(gray,1,1,(i,j)=>{
          const theta=a+(i-.5)*.015,s=Math.sin(theta),c=Math.cos(theta);
          return [s*rad,y-h*j,c*rad,s,0,c,i,j];
        });
      }
      turn(acrylic,[[-.763,.121],[-.6,.121]]);

      // Inner crown, fine vertical ribs and a clear shell with a rolled lip.
      disc(steel,.66,.672,.131,.003);
      disc(pearl,.668,.706,.109,.01);
      turn(pearl,[[.694,.091],[.738,.087],[.858,.084],[.881,.08],[.895,.074],
        [.906,.062],[.912,.039],[.914,0]]);
      for(let i=0;i<10;i++){
        const a=i*tau/10;
        offset(.085*Math.sin(a),.085*Math.cos(a),()=>disc(pearl,.725,.806,.008,.006,16));
      }
      turn(acrylic,[[.663,.128],[.667,.132],[.697,.132],[.702,.13],[.963,.13],
        [.979,.128],[.992,.12],[.998,.105],[1,.076],[1,0]]);
      turn(acrylic,[[.7,.119],[.96,.119],[.974,.111],[.98,.098],[.982,0]]);
    }

    function accessory() {
      if (kind==='syringe') {
        disc(glass,-.48,.59,.076,.007);
        disc(frosted,-.524,-.48,.164,.009);
        disc(white,-.876,.429,.046,.004);
        disc(black,.411,.495,.066,.007);
        disc(white,-.887,-.863,.094,.005);
        disc(lid,.58,.997,.087,.017);
        disc(lid,-.993,-.551,.104,.021);
        // Unnumbered graduation ticks represent the barrel, never a scale.
        for (let i=0;i<40;i++) {
          const len=i%5===0?.091:.049;
          panel(black,.04-len/2,.361-i*.019,.076,len,.004,.003,.001);
        }
      } else if (kind==='covers') {
        for (const z of [-.297,.297]) for (let i=-2;i<=2;i++) offset(i*.604,z,()=>{
          turn(lid,[[-.202,.235],[-.211,.254],[-.209,.273],[-.19,.28],
            [.14,.28],[.186,.269],[.201,.247],[.202,0]],64);
          disc(black,.202,.208,.234,.002,64);
          turn(lid,[[-.198,.235],[.143,.235],[.16,.215],[.16,0]],64);
        });
      } else if (kind==='organizer') {
        panel(glass,0,-.126,0,2.28,1.092,1.564,.076);
        panel(frosted,0,.556,0,2.293,.234,1.584,.063);
        panel(frosted,0,-.605,0,2.246,.085,1.491,.026);
        panel(frosted,0,.155,0,2.246,.023,1.514,.01);
        for (const z of [-.363,.363]) for (let i=-2;i<=2;i++) offset(i*.437,z,()=>{
          turn(frosted,[[-.556,.183],[.129,.183],[.169,.188],[.185,.197],[.185,.207]],48);
        });
        panel(frosted,0,.37,.81,.581,.251,.055,.019);
        panel(white,0,.343,.846,.411,.074,.023,.011);
        for (const x of [-.75,.75]) panel(frosted,x,.435,-.8,.376,.134,.086,.021);
      } else if (kind==='pouch') {
        for (const z of [-.2,.2]) panel(fabric,0,0,z,2.16,1.389,.376,.184);
        panel(black,0,0,0,2.124,1.304,.205,.099);
        panel(gray,0,0,0,2.126,1.31,.028,.011);
        for (const x of [-.071,.071]) {
          panel(metal,x,.676,.009,.12,.085,.19,.023);
          panel(black,x,.613,.243,.09,.042,.304,.019);
        }
      } else if (kind==='fridge') {
        panel(white,0,0,-.104,1.467,1.968,1.185,.119);
        panel(gray,0,0,.479,1.344,1.845,.072,.03);
        panel(white,0,0,.6,1.459,1.949,.204,.09);
        panel(gray,-.526,.015,.702,.171,.485,.024,.011);
        panel(white,-.57,.015,.722,.098,.437,.055,.026);
        for (let i=0;i<18;i++) panel(gray,0,.221-i*.044,-.696,.849,.015,.011,.004);
        for (const x of [-.551,.551]) for (const z of [-.487,.487]) panel(black,x,-.978,z,.167,.042,.158,.016);
      } else if (kind==='container') {
        panel(lid,0,-.122,0,1.382,1.754,1.211,.157);
        panel(black,0,.683,0,1.45,.129,1.291,.046);
        panel(frosted,0,.796,0,1.515,.159,1.354,.061);
        for (const x of [-.36,.36]) panel(frosted,x,.92,0,.706,.12,1.235,.055);
        panel(white,0,.002,.607,.786,.553,.011,.005);
      }
    }

    if (kind==='stack') {
      for (let i=0;i<3;i++) {
        labelRow=i;
        offset((i-1)*.931,i===1 ? .307 : -.307,vial);
      }
    } else if (kind==='vial') vial();
    else if (kind==='bottle'||kind==='spray'||kind==='jar') bottle();
    else if (kind==='pen') pen();
    else if (kind==='box') carton();
    else accessory();
    let radius=0,height=0;
    for (const {vertices} of groups) for (let i=0;i<vertices.length;i+=12) {
      radius=Math.max(radius,Math.hypot(vertices[i],vertices[i+2]));
      height=Math.max(height,Math.abs(vertices[i+1]));
    }
    // Contact shadows live on the ground plane. A stack casts three distinct
    // shadows, each following its vial when viewed from the side.
    function shadow(x,z,rx,rz=rx) {
      grid([rx===rz?0:1,0,0,9],1,1,(i,j) => {
        const u=(i-.5)*3.8,v=(j-.5)*3.8;
        return [x+u*rx,-height-.001,z+v*rz,0,1,0,u,v];
      });
    }
    if (kind==='stack') {
      for (let i=0;i<3;i++) shadow((i-1)*.931,i===1 ? .307 : -.307,.459);
    } else if (kind==='covers') {
      for (const z of [-.297,.297]) for (let i=-2;i<=2;i++) shadow(i*.604,z,.274);
    } else {
      const footprint={
        box:[.771,.433],pen:[.109],spray:[.232],organizer:[1.14,.78],pouch:[1.06,.38],
        fridge:[.69,.679],container:[.65,.58],syringe:[.097]
      }[kind];
      shadow(0,0,...(footprint||[radius*.974]));
    }
    return {groups:groups.sort((a,b)=>a.layer-b.layer),radius,height};
  }

  function shader(gl, type, source) {
    const handle = gl.createShader(type);
    gl.shaderSource(handle, source);
    gl.compileShader(handle);
    if (!gl.getShaderParameter(handle, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(handle);
      gl.deleteShader(handle);
      throw Error(message);
    }
    return handle;
  }

  function mount(canvas, options={}) {
    let gl, program, texture, mesh, rotation, scale, locations, observer, filtering;
    let maxEdge=3840, maxTexture=2048, anisotropy=1, printDensity=1;
    let lost=false, destroyed=false, parts=[];
    let angle=finite(options.angle,0), tilt=finite(options.tilt,6), zoom=finite(options.zoom,1);
    const fail = error => { if (typeof options.onError==='function') options.onError(error); };
    const drop = () => {
      for (const part of parts) {
        gl.deleteBuffer(part.position);
        gl.deleteBuffer(part.index);
      }
      parts=[];
      if (texture) gl.deleteTexture(texture);
      texture=null;
    };

    function densityFor(kind) {
      // Keep a stack's three labels on a single 2K atlas. A large close-up
      // uses an oversampled, single-channel mask when the GPU supports it.
      return kind!=='stack' && maxTexture>=4096 && canvas.height>=900 &&
        finite(options.maxDpr,2)>=1.5 ? 2 : 1;
    }
    function upload() {
      if (destroyed || lost) return;
      const descriptor=product(options);
      // A strength change only changes the ink. Keep all meshes on the GPU.
      const repaint=mesh && mesh.kind===descriptor.kind && mesh.id===descriptor.id;
      if (!repaint) {
        drop();
        mesh=geometry(descriptor);
        mesh.kind=descriptor.kind; mesh.id=descriptor.id;
        texture=gl.createTexture();
      }
      gl.bindTexture(gl.TEXTURE_2D,texture);
      if (printHeights[descriptor.kind]) {
        printDensity=densityFor(descriptor.kind);
        const print=labelTexture(descriptor,printDensity);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.ALPHA,gl.ALPHA,gl.UNSIGNED_BYTE,print);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
        if (filtering) gl.texParameterf(gl.TEXTURE_2D,filtering.TEXTURE_MAX_ANISOTROPY_EXT,anisotropy);
        gl.generateMipmap(gl.TEXTURE_2D);
      } else {
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4));
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      }
      if (repaint) return;
      for (const {vertices,indices,clear,layer} of mesh.groups) {
        const position=gl.createBuffer(), index=gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER,position);
        gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.STATIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,index);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(indices),gl.STATIC_DRAW);
        parts.push({position,index,count:indices.length,clear,shadow:layer===1});
      }
      mesh.groups=null;
    }

    // Project the actual foot of a round package onto the shared set.
    // This is the same perspective and scale as the vertex shader. The
    // near and far edges have different foreshortening at grazing angles.
    function footprint() {
      if (!mesh || destroyed || lost) return null;
      const r=({jar:1.033,bottle:.519,spray:.201,vial:.399,pen:.103})[mesh.kind];
      if(!r)return null;
      const t=clamp(tilt,-85,85)*degree, c=Math.cos(t), s=Math.sin(t);
      const base=mesh.height;
      if(s+.046*base<=0)return null;
      const k=.433*clamp(zoom,.1,8)/Math.max(mesh.radius,base*c+mesh.radius*Math.abs(s));
      const q=1+.046*base*s, near=k*(base*c+r*s)/(q-.046*r*c);
      const far=k*(base*c-r*s)/(q+.046*r*c);
      const rx=k*r/Math.sqrt(q*q-(.046*r*c)**2);
      return {y:(near+far)*.5,rx,ry:(near-far)*.5};
    }
    function draw() {
      if (destroyed || lost || !mesh) return;
      const w=canvas.width,h=canvas.height;
      gl.viewport(0,0,w,h);
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.useProgram(program);
      const a=(angle%360)*degree, t=clamp(tilt,-85,85)*degree;
      const extent=mesh.height*Math.cos(t)+mesh.radius*Math.abs(Math.sin(t));
      const factor=.866*clamp(zoom,.1,8)*Math.min(w/mesh.radius,h/extent);
      gl.uniform4f(rotation,Math.cos(a),Math.sin(a),Math.cos(t),Math.sin(t));
      gl.uniform2f(scale,factor/w,factor/h);
      gl.bindTexture(gl.TEXTURE_2D,texture);
      for (const part of parts) {
        if (part.shadow && options.noShadow) continue;
        gl.depthMask(!part.clear);
        gl.bindBuffer(gl.ARRAY_BUFFER,part.position);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,part.index);
        for (const [location,size,offset] of locations) {
          gl.enableVertexAttribArray(location);
          gl.vertexAttribPointer(location,size,gl.FLOAT,false,48,offset);
        }
        gl.drawElements(gl.TRIANGLES,part.count,gl.UNSIGNED_SHORT,0);
      }
      gl.depthMask(true);
    }

    function backingSize() {
      const w=canvas.clientWidth, h=canvas.clientHeight;
      if (w && h) {
        const phone=Math.min(window.innerWidth||w,window.innerHeight||h)<=600;
        const target=clamp(window.devicePixelRatio||1,1.5,phone?3:2);
        const dpr=Math.min(target,Math.max(.1,finite(options.maxDpr,target)),
          maxEdge/Math.max(w,h),Math.sqrt(3600000/(w*h)));
        const width=Math.max(1,Math.floor(w*dpr)), height=Math.max(1,Math.floor(h*dpr));
        if (canvas.width!==width) canvas.width=width;
        if (canvas.height!==height) canvas.height=height;
      }
    }
    function resize() {
      if (destroyed || lost) return;
      backingSize();
      if (mesh && printHeights[mesh.kind] && densityFor(mesh.kind)!==printDensity) upload();
      draw();
    }
    function init() {
      maxEdge=Math.min(3840,gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)||3840);
      maxTexture=gl.getParameter(gl.MAX_TEXTURE_SIZE)||2048;
      backingSize();
      // Both stages must use matching interpolator precision. Half floats
      // cannot address every texel in a 4K label on a curved surface.
      const highp=gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER,gl.HIGH_FLOAT)?.precision>0;
      program=gl.createProgram();
      for (const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
        const stage=shader(gl,type,highp ? source.replace(/varying mediump/g,'varying highp') : source);
        gl.attachShader(program,stage);
        gl.deleteShader(stage);
      }
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
      locations=[['point',3,0],['normal',3,12],['uv',2,24],['surface',4,32]]
        .map(([attr,size,off])=>[gl.getAttribLocation(program,attr),size,off]);
      rotation=gl.getUniformLocation(program,'rotation');
      scale=gl.getUniformLocation(program,'scale');
      filtering=gl.getExtension('EXT_texture_filter_anisotropic');
      if (filtering) anisotropy=Math.min(4,gl.getParameter(filtering.MAX_TEXTURE_MAX_ANISOTROPY_EXT)||1);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
      upload();
      draw();
    }
    function setPose(pose={}) {
      angle=finite(pose.angle,angle);
      tilt=finite(pose.tilt,tilt);
      zoom=finite(pose.zoom,zoom);
      draw();
    }
    function update(next={}) {
      if (destroyed) return;
      const change=['id','name','size','kind'].some(key=>key in next && next[key]!==options[key]);
      const resized='maxDpr' in next && options.maxDpr!==next.maxDpr;
      options=Object.assign({},options,next);
      if (resized && !lost) backingSize();
      if (change || (resized && mesh && densityFor(mesh.kind)!==printDensity)) upload();
      setPose(next);
    }
    function onLost(event) {
      event.preventDefault();
      lost=true;
      fail(Error('3D context interrupted'));
    }
    function onRestored() {
      parts=[]; texture=null; mesh=null; lost=false;
      try {
        init();
        if (typeof options.onRestore==='function') options.onRestore();
      } catch (error) { destroy(); fail(error); }
    }
    function destroy() {
      if (destroyed) return;
      destroyed=true;
      if (observer) observer.disconnect();
      else window.removeEventListener('resize',resize);
      canvas.removeEventListener('webglcontextlost',onLost);
      canvas.removeEventListener('webglcontextrestored',onRestored);
      if (!lost) {
        drop();
        if (program) gl.deleteProgram(program);
      }
    }
    if (!canvas || typeof canvas.getContext!=='function') return null;
    try {
      gl=canvas.getContext('webgl',{alpha:true,antialias:true,premultipliedAlpha:true});
      if (!gl) { fail(Error('WebGL unavailable')); return null; }
      init();
      canvas.addEventListener('webglcontextlost',onLost);
      canvas.addEventListener('webglcontextrestored',onRestored);
      if (window.ResizeObserver) {
        observer=new window.ResizeObserver(resize);
        observer.observe(canvas);
      } else window.addEventListener('resize',resize);
      return {setAngle:degrees=>setPose({angle:degrees}),setPose,update,resize,destroy,footprint};
    } catch (error) {
      if (gl) destroy();
      fail(error);
      return null;
    }
  }

  window.PureOrbit={mount,product};
})();
