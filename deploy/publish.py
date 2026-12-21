"""Publish pre-built Angular assets and Laravel via explicit FTPS on Plesk."""
from ftplib import FTP_TLS, error_perm
from pathlib import Path
import os, ssl, io, hashlib, zipfile, urllib.request, json, time, sys

base = Path(__file__).resolve().parents[1]
dist = base / 'frontend/dist/frontend/browser'
api = base / 'api'
site = 'https://tracker.gr-kickerking.de'
release = os.environ['RELEASE']
assert (api/'vendor/autoload.php').is_file() and (dist/'ngsw.json').is_file()
archive = io.BytesIO()
with zipfile.ZipFile(archive, 'w', compression=zipfile.ZIP_DEFLATED) as z:
    for folder in ('app','config','database/migrations','vendor'):
        for f in sorted((api/folder).rglob('*')):
            if f.is_file():
                z.write(f,f.relative_to(api))
    for f in ('composer.json','bootstrap/app.php','bootstrap/routes.php'):
        z.write(api/f,f)
    z.writestr('VERSION',release)
digest = hashlib.sha256(archive.getbuffer()).hexdigest()
ftp = FTP_TLS(context=ssl.create_default_context(), timeout=90)
ftp.connect('server1.15grad.com')
ftp.login('kk_tracker_deploy', os.environ['DEPLOY_PASSWORD'])
ftp.prot_p()
assert ftp.pwd() == '/' and 'public' in ftp.nlst() and 'httpdocs' not in ftp.nlst()
def put(name, data):
    tmp = name+'.tmp-'+digest[:10]
    ftp.storbinary('STOR '+tmp,io.BytesIO(data),blocksize=262144)
    ftp.rename(tmp,name)
def check():
    for attempt in range(10):
        try:
            with urllib.request.urlopen(site+'/api/health?release='+release, timeout=90) as response:
                if json.load(response).get('release') == release:
                    print('Verified Laravel', release, flush=True)
                    return
        except (ValueError, OSError) as exc:
            print('Health check:',str(exc)[:70],flush=True)
        time.sleep(3)
    raise RuntimeError('Unexpected release')
if '--init' in sys.argv:
    assert not any(n.endswith('.env') for n in ftp.nlst('-a'))
    put('.env', Path(os.environ['PRODUCTION_ENV']).read_bytes())
    ftp.sendcmd('SITE CHMOD 600 .env')
if '--frontend-only' not in sys.argv:
    print('Uploading Laravel',digest[:12],flush=True)
    put(digest+'.zip', archive.getvalue())
    put('public/.htaccess',(api/'public/.htaccess').read_bytes())
    previous = io.BytesIO()
    if 'public/index.php' in ftp.nlst('public'):
        ftp.retrbinary('RETR public/index.php',previous.write)
    put('public/index.php',(base/'deploy/entry.php').read_text().replace('__BUNDLE_HASH__',digest).encode())
    try:
        check()
    except Exception:
        if previous.tell():
            put('public/index.php',previous.getvalue())
        raise
if '--api-only' not in sys.argv:
    check()
    # Existing hashed chunks remain available for installed PWAs during updates.
    for folder in [dist,*sorted(p for p in dist.rglob('*') if p.is_dir())]:
        path = (Path('public') / folder.relative_to(dist)).as_posix()
        if path != 'public':
            try: ftp.mkd(path)
            except error_perm: ftp.cwd('/'+path); ftp.cwd('/')
        remote = {s.split('/')[-1] for s in ftp.nlst(path)}
        for f in sorted(folder.iterdir()):
            if f.is_dir() or f.name in ['index.html','ngsw.json']: continue
            if '-' in f.stem and f.name in remote and f.suffix in ['.js','.css','.woff2']: continue
            put(path+'/'+f.name,f.read_bytes())
    for name in ['index.html','ngsw.json']:
        put('public/'+name,(dist/name).read_bytes())
    for path in ['/','/games','/account','/training']:
        with urllib.request.urlopen(site+path,timeout=20) as r:
            assert b'<app-root' in r.read()
    print('Frontend verified')
ftp.quit()
