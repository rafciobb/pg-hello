// Bezpiecznik edytora (zwykły skrypt, nie moduł – działa nawet wtedy, gdy moduły się nie załadują).
// Po niepełnej aktualizacji przez FTP (pliki z różnych wersji) zamiast pustego podglądu
// pokazuje, co się stało i co zrobić.
(function () {
  function show(detail) {
    if (window.__diggujEditorLoaded) return;
    var box = document.getElementById('canvasContainer');
    if (!box || box.getAttribute('data-boot-error')) return;
    box.setAttribute('data-boot-error', '1');
    box.innerHTML = '<div style="max-width:640px;padding:24px;border:1px solid #f0e040;border-radius:8px;background:#1a1a1a;line-height:1.6">'
      + '<b style="color:#f0e040">⚠️ Edytor nie uruchomił się.</b><br>'
      + 'Najczęściej oznacza to, że na serwerze są pliki z różnych wersji (np. po niepełnym wgraniu aktualizacji przez FTP).<br>'
      + 'Wgraj ponownie <b>wszystkie</b> pliki z ostatniej paczki – szczególnie <code>js/render.js</code>, <code>js/editor.js</code> i <code>js/export.js</code> – '
      + 'wybierając „Nadpisz”, a potem odśwież stronę (<b>Ctrl+F5</b>). Twoje posty są bezpieczne w bazie danych.'
      + '<div style="margin-top:12px;font-size:12px;color:#888">Szczegóły: <span class="boot-detail"></span></div></div>';
    box.querySelector('.boot-detail').textContent = detail || 'brak';
  }
  window.addEventListener('error', function (e) {
    if (e instanceof ErrorEvent) show(e.message); // błędy skryptów (nie: brakujące obrazki)
  }, true);
  setTimeout(function () { show('skrypty edytora nie wystartowały w ciągu 20 s'); }, 20000);
})();
