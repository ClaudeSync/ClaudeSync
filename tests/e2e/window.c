// What the test of the background mode does to the window from outside: state, close (its X), icon (a click on the icon next to the clock).
// x86_64-w64-mingw32-gcc window.c -o window.exe
#include <windows.h>
#include <shellapi.h>
#include <stdio.h>
int main(int n, char **v) {
  HWND w = FindWindowA("ClaudeSyncMain", NULL); DWORD id = 0;
  if (!w) { puts("none"); return 0; }
  GetWindowThreadProcessId(w, &id);
  if (!strcmp(v[1], "state")) printf("%s %lu\n", IsWindowVisible(w) ? "open" : "hidden", id);
  if (!strcmp(v[1], "close")) PostMessageA(w, WM_CLOSE, 0, 0);
  if (!strcmp(v[1], "icon")) PostMessageA(w, WM_APP + 71, 0, MAKELPARAM(NIN_SELECT, 1));
  return 0;
}
