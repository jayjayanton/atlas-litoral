/* Presentation-only controls. These previews never alter the analytical workspace. */
(() => {
  const tabs = [...document.querySelectorAll('[data-litoral-mode]')];
  const scene = document.querySelector('.litoral-map-scene');
  const panel = document.getElementById('litoral-demo-panel');
  if (!tabs.length || !scene || !panel) return;

  const views = {
    territory: {
      kicker: 'DEL CONTEXTO AL DETALLE', title: 'Mira más cerca.',
      text: 'Explora cantones, parroquias, zonas y sectores censales.',
      link: 'Abrir el mapa territorial', href: '#explorar',
    },
    audience: {
      kicker: 'PERSONAS EN SU CONTEXTO', title: 'Conoce las audiencias.',
      text: 'Compara grupos de edad e ingresos estimados de los hogares.',
      link: 'Explorar hogares e ingresos', href: '#sectores',
    },
    services: {
      kicker: 'LO QUE IMPORTA ESTÁ CERCA', title: 'Evalúa el entorno.',
      text: 'Ajusta el peso de escuelas, hospitales, vías y otros servicios.',
      link: 'Explorar la aptitud del sitio', href: '#aptitud',
    },
  };
  function activate(tab, focus = false) {
    const mode = tab.dataset.litoralMode;
    const view = views[mode];
    if (!view) return;
    for (const item of tabs) {
      const active = item === tab;
      item.setAttribute('aria-selected', String(active));
      item.tabIndex = active ? 0 : -1;
    }
    scene.dataset.scene = mode;
    panel.setAttribute('aria-labelledby', tab.id);
    document.getElementById('litoral-demo-kicker').textContent = view.kicker;
    document.getElementById('litoral-demo-title').textContent = view.title;
    document.getElementById('litoral-demo-text').textContent = view.text;
    const link = document.getElementById('litoral-demo-link');
    link.textContent = view.link;
    link.setAttribute('href', view.href);
    if (focus) tab.focus();
  }
  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener('click', () => activate(tab));
    tab.addEventListener('keydown', event => {
      let target;
      if (event.key === 'ArrowRight') target = (index + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') target = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === 'Home') target = 0;
      else if (event.key === 'End') target = tabs.length - 1;
      else return;
      event.preventDefault();
      activate(tabs[target], true);
    });
  }
})();
