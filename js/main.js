(function () {
  function boot() {
    Renderer.init(document.getElementById('canvas'));
    Interaction.init(document.getElementById('canvas'));
    UI.init();

    Store.onChange(function (reason) {
      UI.onChange(reason);
      Renderer.requestDraw();
      if (reason === 'data' || reason === 'restore' || reason === 'selection') {
        UI.scheduleSave();
      }
    });

    const saved = IO.loadAutosave();
    if (saved && saved.nodes && saved.nodes.length) {
      Store.load(saved);
      UI.setStatusSaved(true);
    } else {
      Store.createWelcome();
      Layout.fitView();
      UI.setStatusSaved(true);
    }

    UI.renderInspector();
    UI.renderStatus();
    Renderer.requestDraw();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();