"""Single-session Windows app adapter. stdout contains only non-content evidence."""
import ctypes as c
from ctypes import wintypes as w
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from urllib.parse import urlencode

from PIL import ImageGrab
import win32api
import win32event
import win32gui as gui
import win32job
import win32process

user = c.WinDLL("user32")
kernel = c.WinDLL("kernel32")
user.SetProcessDPIAware()
user.OpenInputDesktop.restype = w.HANDLE
user.CloseDesktop.argtypes = [w.HANDLE]
kernel.OpenProcess.restype = w.HANDLE
kernel.QueryFullProcessImageNameW.argtypes = [w.HANDLE, w.DWORD, w.LPWSTR, c.POINTER(w.DWORD)]
kernel.CloseHandle.argtypes = [w.HANDLE]
system = Path(os.environ["SystemRoot"]) / "System32"
programs = Path(os.environ["ProgramFiles"])
apps = {
    "Calculator": (system / "calc.exe", "microsoft.windowscalculator_", "calculatorapp.exe"),
    "Notepad": (system / "notepad.exe", "microsoft.windowsnotepad_", "notepad.exe"),
    "Google Chrome": (programs / "Google/Chrome/Application/chrome.exe", None, "chrome.exe"),
}
app, verb = sys.argv[1:3]
binary, package, executable = apps.get(app, (None, None, None))
package_id = None
started = time.monotonic()
info = dict(target=app, verb=verb, launchedPid=None, hwnd=None, pid=None, focused=False,
            visible=False, verified=False, typed=False, phases={})


def elapsed():
    return round((time.monotonic() - started) * 1000)


def phase(name):
    info["phases"][name] = elapsed()


def pid(hwnd):
    return win32process.GetWindowThreadProcessId(hwnd)[1] if hwnd else None


def session(process):
    result = w.DWORD()
    if not kernel.ProcessIdToSessionId(process, c.byref(result)):
        raise RuntimeError("Cannot establish interactive session ownership.")
    return result.value


def check_desktop():
    handle = user.OpenInputDesktop(0, False, 0x0001)
    if not handle:
        raise RuntimeError("Input desktop unavailable. Unlock Windows and retry.")
    try:
        size = w.DWORD()
        name = c.create_unicode_buffer(256)
        if not user.GetUserObjectInformationW(w.HANDLE(handle), 2, name, c.sizeof(name), c.byref(size)) or name.value.lower() != "default":
            raise RuntimeError("Desktop changed. Return to the unlocked Windows desktop.")
    finally:
        user.CloseDesktop(handle)


def image(hwnd):
    handle = kernel.OpenProcess(0x1000, False, pid(hwnd))
    if not handle:
        return None
    try:
        buf = c.create_unicode_buffer(32768)
        if kernel.QueryFullProcessImageNameW(handle, 0, buf, c.byref(w.DWORD(len(buf)))):
            return Path(buf.value)
    finally:
        kernel.CloseHandle(handle)


def children(hwnd):
    found = []
    gui.EnumChildWindows(hwnd, lambda child, _: found.append(child), None)
    return found


def matches(hwnd):
    path = image(hwnd)
    if not path:
        return False
    if path == binary:
        return True
    if package and path.is_relative_to(programs / "WindowsApps"):
        folder = path.relative_to(programs / "WindowsApps").parts[0].lower()
        if package_id:
            product, publisher = package_id.split('!')[0].lower().rsplit('_',1)
            return folder.startswith(product+'_') and folder.endswith('_'+publisher)
        return folder.startswith(package) and folder.endswith("__8wekyb3d8bbwe") and path.name.lower() == executable
    return False


def identity(hwnd):
    if not hwnd or not gui.IsWindow(hwnd) or not gui.IsWindowVisible(hwnd) or gui.GetWindow(hwnd, 4):
        return None
    cloaked = w.DWORD()
    c.windll.dwmapi.DwmGetWindowAttribute(w.HWND(hwnd), 14, c.byref(cloaked), 4)
    if cloaked.value:
        return None
    if (app == "Calculator" or package_id) and image(hwnd) == system / "ApplicationFrameHost.exe":
        return next((h for h in children(hwnd) if gui.GetClassName(h) == "Windows.UI.Core.CoreWindow" and matches(h)), None)
    return hwnd if matches(hwnd) else None


def discover():
    found = []

    def visit(hwnd, _):
        try:
            child = identity(hwnd)
            if child and session(pid(child)) == info["session"]:
                if verb == "search" and not search_title(hwnd):
                    return
                if verb == "type" and not scratch_title(hwnd):
                    return
                found.append((hwnd, child))
        except (OSError, gui.error):
            pass  # window destroyed during enumeration

    gui.EnumWindows(visit, None)
    return sorted(found, key=lambda pair: gui.IsIconic(pair[0]))


def youtube_title(hwnd):
    return gui.GetWindowText(hwnd).casefold().removesuffix(" - google chrome").endswith("youtube")


def search_title(hwnd):
    return gui.GetWindowText(hwnd).casefold().startswith(sys.argv[3].casefold() + " - google search")


def focus_control(handle):
    # Only numbers from Win32 and a fixed app key are used here.
    script = Path(__file__).with_name("focus-window.ps1").read_text(encoding="utf8")
    key = app if app in apps else 'Installed'
    prefix = f"$targetHandle = {handle}; $targetPid = {pid(handle)}; $targetApp = '{key}'\n"
    job = win32job.CreateJobObject(None, "")
    limits = win32job.QueryInformationJobObject(job, win32job.JobObjectExtendedLimitInformation)
    limits["BasicLimitInformation"]["LimitFlags"] |= win32job.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    win32job.SetInformationJobObject(job, win32job.JobObjectExtendedLimitInformation, limits)
    with subprocess.Popen([str(system / "WindowsPowerShell/v1.0/powershell.exe"), "-NoProfile",
                           "-NonInteractive", "-Command", prefix + script], stdin=subprocess.PIPE,
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                          creationflags=subprocess.CREATE_NO_WINDOW) as worker:
        try:
            win32job.AssignProcessToJobObject(job, int(worker._handle))
            worker.communicate(b"ready\r\n", timeout=6)
            return worker.returncode
        except subprocess.TimeoutExpired:
            return -1
        finally:
            job.Close()
            if worker.poll() is None:
                worker.kill()


def scratch_title(hwnd):
    return gui.GetWindowText(hwnd).lstrip("*").startswith(sys.argv[3] + " - ")


def type_check(hwnd):
    # No global keyboard injection, shortcuts, clipboard, or arbitrary input.
    name, index = sys.argv[3:5]
    if not re.fullmatch(r"ARC-check-[0-9a-f]{12,32}\.txt", name) or not re.fullmatch(r"10|[1-9]", index):
        raise RuntimeError("Invalid acceptance document.")
    editors = [h for h in children(hwnd) if gui.IsWindowVisible(h) and gui.GetClassName(h) in ("RichEditD2DPT", "Edit")]
    if len(editors) != 1:
        raise RuntimeError("No unique editable Notepad control.")
    editor = editors[0]
    info["editorHwnd"] = editor

    def confirm():
        if (foreground_root() != hwnd or identity(hwnd) != hwnd or not scratch_title(hwnd)
                or not gui.IsChild(hwnd, editor) or pid(editor) != info["pid"] or not gui.IsWindowVisible(editor)):
            raise RuntimeError("Active document or editor changed. Typing stopped.")

    def message(code, wp, lp):
        value = c.c_size_t()
        if not user.SendMessageTimeoutW(w.HWND(editor), code, wp, lp, 2, 500, c.byref(value)):
            raise RuntimeError("Editor unavailable. Check the test tab.")
        return value.value

    def read():
        confirm()
        if message(14, 0, 0) > 512:
            raise RuntimeError("Unexpected editor content. No further input.")
        buf = c.create_unicode_buffer(514)
        message(13, len(buf), c.byref(buf))
        return buf.value

    before = read()
    if not re.fullmatch(r"(?:ARC verification sentence (?:10|[1-9])\. ){0,9}", before):
        raise RuntimeError("Unexpected document content. Use a fresh empty ARC test file.")
    sentence = f"ARC verification sentence {index}. "
    if sentence in before:
        raise RuntimeError("Sentence already present. Refusing duplicate input.")
    confirm()
    message(0xB1, len(before), len(before))  # EM_SETSEL at end of known test text
    for char in sentence:
        confirm()
        info["typed"] = True
        message(0x102, ord(char), 1)  # WM_CHAR only to this specific editor
    info["textVerified"] = read() == before + sentence
    if not info["textVerified"]:
        raise RuntimeError("Notepad text did not match. Inspect test tab before retrying.")
    phase("text")


def foreground_root():
    foreground = gui.GetForegroundWindow()
    return gui.GetAncestor(foreground, 2) if foreground else None


def execute():
    global binary, package, executable, package_id
    check_desktop()
    if app not in apps:
        sys.path.insert(0,str(Path(__file__).resolve().parent))
        from catalog import resolve_app
        label,binary,package_id=resolve_app(app)
        package=package_id
        info['resolvedName']=label
        phase('catalog')
    info["session"] = session(os.getpid())
    info["initialForeground"] = gui.GetForegroundWindow()
    targets = discover()
    if verb in ("youtube", "search"):
        if app != "Google Chrome" or len(sys.argv) != (3 if verb == "youtube" else 4):
            raise RuntimeError("Invalid browser search.")
        previous_windows = {hwnd for hwnd, _ in targets}
        url = "https://www.youtube.com/" if verb == "youtube" else "https://www.google.com/search?" + urlencode({"q":sys.argv[3]})
        subprocess.Popen([str(binary), "--new-window", url], stdin=subprocess.DEVNULL,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, close_fds=True)
        targets = []
        while not targets and elapsed() < 12000:
            time.sleep(.12)
            targets = [pair for pair in discover() if pair[0] == foreground_root() and (verb != "youtube" or (pair[0] not in previous_windows and youtube_title(pair[0])))]
    if not targets and verb == "launch":
        if package_id:
            os.startfile("shell:AppsFolder\\"+package_id)
        else:
            proc = subprocess.Popen([str(binary)], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                    stderr=subprocess.DEVNULL, close_fds=True)
            info["launchedPid"] = proc.pid
        phase("launch")
        while not targets and elapsed() < 8000:
            time.sleep(.12)
            targets = discover()
    if not targets:
        raise RuntimeError("No matching visible window on this desktop. Open the requested app or test tab and retry.")
    hwnd, control = targets[0]
    info.update(hwnd=hwnd, pid=pid(hwnd), appPid=pid(control), control=control)
    phase("discovery")
    if gui.IsIconic(hwnd):
        user.ShowWindowAsync(w.HWND(hwnd), 9)
        time.sleep(.25)
    if identity(hwnd) != control:
        raise RuntimeError("Window changed before activation. Reopen the requested app.")
    info["activation"] = gui.GetForegroundWindow() == hwnd or bool(user.SetForegroundWindow(w.HWND(hwnd)))
    phase("activation")
    time.sleep(.15)
    if foreground_root() != hwnd:
        check_desktop()
        if identity(hwnd) != control or pid(control) != info["appPid"]:
            raise RuntimeError("Target changed during activation.")
        info["uiaExit"] = focus_control(control)
        phase("automation")
        if foreground_root() == hwnd and identity(hwnd) == control:
            info["raised"] = bool(user.SetWindowPos(w.HWND(hwnd), 0, 0, 0, 0, 0, 0x43))

    def exposed():
        if (identity(hwnd) != control or pid(control) != info["appPid"] or gui.IsIconic(hwnd)):
            return False
        l, t, r, b = gui.GetWindowRect(hwnd)
        if r-l < 80 or b-t < 60:
            return False
        # Sample the surface, not a single diagonal. A corner overlay can
        # obscure a few points while the application is plainly visible.
        grid = (.1, .3, .5, .7, .9)
        roots = [gui.GetAncestor(gui.WindowFromPoint((int(l+(r-l)*u), int(t+(b-t)*v))), 2)
                 for u in grid for v in grid]
        info["visibleSamples"] = roots.count(hwnd)
        info["centerVisible"] = roots[12] == hwnd
        if not info["centerVisible"] and roots[12]:
            info["coveringHwnd"] = roots[12]
            info["coveringTopmost"] = bool(gui.GetWindowLong(roots[12], -20) & 8)
        return info["centerVisible"] and info["visibleSamples"] >= 20

    deadline = time.monotonic() + 2.5
    while time.monotonic() < deadline:
        time.sleep(.12)
        info["focused"] = foreground_root() == hwnd
        info["visible"] = exposed()
        if info["visible"] and (info["focused"] or verb == "launch"):
            check_desktop()
            if verb == "launch" and os.environ.get("ARC_VERIFY_LAUNCH_WITH_VISION") != "1":
                left, top, right, bottom = gui.GetWindowRect(hwnd)
                info.update(verified=True, width=right-left, height=bottom-top, windowOnly=True)
                phase("verification")
                return
            if verb == "type":
                type_check(hwnd)
            with ImageGrab.grab(bbox=gui.GetWindowRect(hwnd), all_screens=True) as frame:
                info["focused"] = foreground_root() == hwnd
                if not exposed() or (not info["focused"] and verb != "launch") or not frame.convert("L").getextrema()[1]:
                    if verb == "type":
                        raise RuntimeError("Focus changed after typing. Review the scratch tab.")
                    continue
                if verb == "youtube" and not youtube_title(hwnd):
                    raise RuntimeError("The YouTube window is no longer visible.")
                if verb == "search" and not search_title(hwnd):
                    raise RuntimeError("The expected search page is no longer visible.")
                info.update(verified=True, width=frame.width, height=frame.height)
                phase("verification")
                return
    if not info["focused"]:
        user.FlashWindow(w.HWND(hwnd), True)
        raise RuntimeError("Windows kept another window in front. Select the flashing taskbar button and retry.")
    if info.get("coveringTopmost"):
        raise RuntimeError("Focus acquired but an always-on-top window covers the target. Move or unpin it and retry.")
    raise RuntimeError("Target is covered or minimized. Restore it and move overlapping windows away.")


try:
    mutex = win32event.CreateMutex(None, True, "Local\\ARCWindowsAdapter")
    if win32api.GetLastError() == 183:
        raise RuntimeError("A Windows adapter is still running in this session.")
    execute()
except RuntimeError as error:
    info["error"] = str(error)
except Exception as error:
    info["error"] = f"Windows adapter {type(error).__name__} at line {error.__traceback__.tb_lineno}. Verify window ownership."
finally:
    info["foreground"] = gui.GetForegroundWindow()
    info["foregroundRoot"] = foreground_root()
    info["foregroundPid"] = pid(info["foreground"])
    info["durationMs"] = elapsed()
    print(json.dumps(info))
sys.exit(0 if info["verified"] else 3)
