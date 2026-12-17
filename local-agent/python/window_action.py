"""One allowlisted Windows action. No user text is passed to a shell."""
import ctypes as c
from ctypes import wintypes as w
import json
import os
from pathlib import Path
import subprocess
import sys
import time
from PIL import ImageGrab

user = c.WinDLL("user32")
kernel = c.WinDLL("kernel32")
kernel.OpenProcess.restype = w.HANDLE
kernel.QueryFullProcessImageNameW.argtypes = [w.HANDLE, w.DWORD, w.LPWSTR, c.POINTER(w.DWORD)]
kernel.CloseHandle.argtypes = [w.HANDLE]
user.GetForegroundWindow.restype = w.HWND
user.SetProcessDPIAware()
system = Path(os.environ["SystemRoot"]) / "System32"
chrome = Path(os.environ["ProgramFiles"]) / "Google/Chrome/Application/chrome.exe"
apps = {
    "Calculator": (system / "calc.exe", {"calculatorapp.exe", "calculator.exe"}),
    "Notepad": (system / "notepad.exe", {"notepad.exe"}),
    "Google Chrome": (chrome, {"chrome.exe"}),
}
binary, names = apps[sys.argv[1]]

callback = c.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)

def matches(hwnd, child=False):
    if not hwnd or not user.IsWindowVisible(hwnd):
        return False
    pid = w.DWORD()
    user.GetWindowThreadProcessId(hwnd, c.byref(pid))
    handle = kernel.OpenProcess(0x1000, False, pid)
    if not handle:
        return False
    try:
        buf = c.create_unicode_buffer(32768)
        if not kernel.QueryFullProcessImageNameW(handle, 0, buf, c.byref(w.DWORD(len(buf)))):
            return False
        path = Path(buf.value)
        if not child and sys.argv[1] == "Calculator" and path == system / "ApplicationFrameHost.exe":
            found = []

            @callback
            def inspect(control, _):
                if matches(control, True):
                    found.append(control)
                return True

            user.EnumChildWindows(hwnd, inspect, 0)
            return bool(found)
        if path.name.lower() not in names:
            return False
        packages = Path(os.environ["ProgramFiles"]) / "WindowsApps"
        return path == binary or (sys.argv[1] != "Google Chrome" and path.is_relative_to(packages)
            and path.relative_to(packages).parts[0].lower().startswith(("microsoft.windowscalculator_", "microsoft.windowsnotepad_")))
    finally:
        kernel.CloseHandle(handle)

def windows():
    targets = []

    @callback
    def visit(hwnd, _):
        cloaked = w.DWORD()
        c.windll.dwmapi.DwmGetWindowAttribute(hwnd, 14, c.byref(cloaked), 4)
        # Ignore tool palettes, owned popups and invisible bridge windows.
        if not cloaked.value and not user.GetWindow(hwnd, 4) and matches(hwnd):
            targets.append(hwnd)
        return True

    user.EnumWindows(visit, 0)
    return targets

targets = windows()
if not targets:
    if sys.argv[2] == "focus":
        sys.exit(2)
    subprocess.Popen([str(binary)], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                     stderr=subprocess.DEVNULL, close_fds=True)

deadline = time.monotonic() + 10
requested = False
stage = 4
while time.monotonic() < deadline:
    time.sleep(.18)
    if not requested:
        targets = windows()
        if targets:
            stage = 5
            user.ShowWindowAsync(targets[0], 9 if user.IsIconic(targets[0]) else 5)
            # Windows can deny focus to a background process. Raise the
            # requested application without typing into the existing window.
            user.SetForegroundWindow(targets[0])
            time.sleep(.12)
            if not matches(user.GetForegroundWindow()):
                stage = 6
                if matches(targets[0]):
                    user.SetWindowPos(targets[0], 0, 0, 0, 0, 0, 0x43)
                    time.sleep(.15)
                    if not matches(user.GetForegroundWindow()):
                        user.FlashWindow(targets[0], True)
            requested = True
    win = user.GetForegroundWindow()
    if not matches(win):
        if sys.argv[2] == "focus" or not targets or not matches(targets[0]):
            continue
        win = targets[0]
    if user.IsIconic(win):
        continue
    stage = 7
    rect = w.RECT()
    if not user.GetWindowRect(win, c.byref(rect)):
        continue
    box = (rect.left, rect.top, rect.right, rect.bottom)
    if rect.right - rect.left < 80 or rect.bottom - rect.top < 60:
        continue
    def exposed():
        if sys.argv[2] == "focus" and win != user.GetForegroundWindow():
            return False
        for u, v in ((.5,.5),(.25,.25),(.75,.75)):
            point = w.POINT(int(rect.left + u*(rect.right-rect.left)), int(rect.top + v*(rect.bottom-rect.top)))
            if user.GetAncestor(user.WindowFromPoint(point), 2) != win:
                return False
        return True
    if not exposed():
        continue
    with ImageGrab.grab(bbox=box, all_screens=True) as frame:
        stage = 8
        if exposed() and matches(win) and frame.convert("L").getextrema()[1] > 0:
            print(json.dumps({"width": frame.width, "height": frame.height}))
            sys.exit(0)
sys.exit(stage)
