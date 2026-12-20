"""Read-only shell catalog and bounded, local file discovery."""
import os
import sys
import re
import json
import time
from pathlib import Path


def catalog():
    import win32com.client
    folder = win32com.client.Dispatch("Shell.Application").Namespace("shell:AppsFolder")
    allowed = [Path(os.environ[key]) for key in ("ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA", "SystemRoot") if os.environ.get(key)]
    for item in folder.Items():
        try:
            label = item.Name.strip()
            ident = item.ExtendedProperty("System.AppUserModel.ID")
            target = item.ExtendedProperty("System.Link.TargetParsingPath")
            if not label or not ident or re.search(r"\b(uninstall|remove|setup|update|repair|install|powershell|terminal|command prompt|registry editor|run as)\b", label, re.I):
                continue
            if target:
                if not re.match(r'^[a-zA-Z]:\\', target):
                    continue
                exe = Path(target).resolve()
                if exe.suffix.lower() != '.exe' or not exe.is_file() or not any(exe.is_relative_to(root) for root in allowed):
                    continue
                if exe.stem.lower() in ('cmd','powershell','pwsh','wscript','mshta','rundll32','cscript','regedit','msiexec','conhost','shutdown'):
                    continue
                yield label, exe, None
            elif re.fullmatch(r"[\w.-]+_[a-z0-9]+![\w.-]+", ident, re.I):
                yield label, None, ident
        except Exception:
            continue


def resolve_app(name):
    key = name.casefold()
    options = [row for row in catalog() if row[0].casefold() == key or row[0].casefold() == 'microsoft '+key]
    if len(options) != 1:
        raise RuntimeError("No unique installed app matched. Search installed applications for its exact display name.")
    return options[0]


def files(query, extension, project):
    import datetime
    home = Path(os.environ['USERPROFILE'])
    arc = Path(__file__).resolve().parents[2]
    roots = [arc]
    if not project:
        for base in [home, home/'OneDrive']:
            roots.extend(base/name for name in ['Desktop','Documents','Downloads','Projects','Pictures','source','dev','code'])
        roots.extend(Path(s) for s in os.environ.get('ARC_SEARCH_ROOTS','').split(';') if re.match(r'^[a-zA-Z]:\\.', s))
    deadline = time.monotonic()+9
    words = re.findall(r'\w+', query.casefold())
    skipped = {'node_modules','appdata','dist','build','venv','__pycache__','coverage','windows','program files','reports'}
    text = {'.md','.txt','.ts','.tsx','.js','.jsx','.py','.java','.css','.html','.go','.cs','.rs','.cpp','.c','.sql','.mjs'}
    visited = set()
    matches = []
    budget = 24000000
    queue = list(roots)
    while queue and time.monotonic() < deadline and len(visited)<12000:
        folder = queue.pop(0)
        if folder in visited:
            continue
        visited.add(folder)
        try:
            if folder.is_symlink() or getattr(folder,'is_junction',lambda:False)() or not folder.is_dir():
                continue
            for item in folder.iterdir():
                if time.monotonic() >= deadline:
                    break
                try:
                    low=item.name.lower()
                    if low.startswith(('.', '~')) or low in skipped or re.search('credential|password|secret|token|private.key|vault|^id_rsa',low):
                        continue
                    attr=item.lstat()
                    if attr.st_file_attributes & (0x400|0x1000|0x40000|0x400000|2|4):
                        continue
                    directory=item.is_dir()
                    if directory:
                        queue.append(item)
                    ext=item.suffix.lower()
                    if extension=='pdf' and ext!='.pdf' or extension=='image' and ext not in {'.jpg','.png','.jpeg','.webp','.heic','.gif','.bmp'}:
                        continue
                    name=all(w in low for w in words)
                    score=3 if name else 0
                    if not name and all(w in str(item.parent).lower() for w in words):
                        score=1
                    if not score and project and ext in text and not directory and attr.st_size<350000 and budget>0:
                        budget-=attr.st_size
                        data=item.read_text(encoding='utf8',errors='ignore').lower()
                        if all(w in data for w in words):
                            score=2
                    if score:
                        matches.append((score,attr.st_mtime,dict(title=item.name,path=str(item),source="Windows",
                            summary='Folder' if directory else 'Project text match' if score==2 else 'File',
                            date=datetime.datetime.fromtimestamp(attr.st_mtime,datetime.timezone.utc).isoformat())))
                except (OSError,ValueError):
                    continue
        except OSError:
            continue
    return [m[2] for m in sorted(matches,key=lambda x:x[:2],reverse=True)[:30]]


if __name__=='__main__':
    request=json.load(sys.stdin)
    query=request['query'].casefold()
    if request['source']=='apps':
        results=[dict(title=label,summary='Installed application',source='Windows',path=str(exe or package))
                 for label,exe,package in catalog() if query=='*' or query in label.casefold()]
    else:
        results=files(query,request.get('extension'),request.get('project'))
    print(json.dumps(results[:30]))
