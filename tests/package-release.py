from pathlib import Path
from datetime import datetime, timezone
import hashlib,json,re,shutil,struct,zipfile
root=Path(__file__).resolve().parents[1]
version=json.loads((root/'package.json').read_text())['version']
reports={name:json.loads((root/'verification'/name).read_text()) for name in ['browser-result.json','native-result.json','transfers-result.json','integrations-result.json','auth-result.json','live-email-result.json','settings-result.json','preparation-result.json']}
assert all(report.get('passed') is True for report in reports.values()),'Verification report failed'
for name in ['browser-result.json','native-result.json','integrations-result.json','auth-result.json','live-email-result.json','settings-result.json','preparation-result.json']:
 assert reports[name].get('version')==version,(name,'Version mismatch')
assert not reports['native-result.json'].get('networkChecksSkipped'),'Live API checks were skipped'
exe=root/'src-tauri/target/debug/noir.exe'
binary=exe.read_bytes();pe=struct.unpack_from('<I',binary,0x3c)[0];subsystem=struct.unpack_from('<H',binary,pe+24+68)[0]
assert binary[:2]==b'MZ' and subsystem==2,'Executable must use Windows GUI subsystem'
assert re.search(rb'--remote-debugging-port=\d+',binary) is None,'QA debugging argument remains'
assert b'com.panther.launcher.qa' not in binary,'QA application identifier remains'
for line in (root/'.env').read_text(encoding='utf-8').splitlines():
 if line.startswith('SUPABASE_ACCESS_TOKEN='):
  secret=line.split('=',1)[1].strip().strip('"').strip("'").encode()
  if secret:
   assert secret not in binary,'Management token must not be bundled'
   for asset in (root/'dist').rglob('*'):
    if asset.is_file():assert secret not in asset.read_bytes(),'Management token found in frontend asset'
release=root/'release';release.mkdir(exist_ok=True)
destination=release/'Panther.exe'
try: shutil.copy2(exe,destination)
except PermissionError:
 destination=release/f'Panther-{version}.exe';shutil.copy2(exe,destination)
for name in ['aria2','7zip','legendary']:
 shutil.copytree(root/'src-tauri/resources'/name,release/name,dirs_exist_ok=True)
shutil.copytree(root/'licenses',release/'licenses',dirs_exist_ok=True)
shutil.copy2(root/'THIRD_PARTY.md',release/'THIRD_PARTY.md')
info={'version':version,'builtAt':datetime.now(timezone.utc).isoformat(),'exe':destination.name,'sha256':hashlib.sha256(binary).hexdigest(),'stack':'Rust, Tauri 2, React/TypeScript','checks':{name:report['checks'] for name,report in reports.items()},'personalStoreLoginVerified':False,'cloudUploadRestoreVerified':False,'supabaseMigrationStatus':'Applied and verified: four RLS-protected tables and private panther-saves bucket','emailConfirmation':'Default Supabase email; verified real confirmation link returns to Panther','realInboxDeliveryVerified':False,'steamEpicInstallLaunch':'Official store client handoff; personal end-to-end test pending'}
(release/'build-info.json').write_text(json.dumps(info,indent=2)+'\n',encoding='utf-8')
(release/'START-HERE.txt').write_text(f'''Panther {version}

Open Panther.exe. Keep aria2, 7zip, and legendary beside it.
Source project: E:\\Apps\\Panther

Settings > Integrations contains Steam and Epic Games only.
Sign in to your Panther account first, then connect each store.
Owned-library imports are included. Steam/Epic Install and Play use the
respective official Windows client, which must be installed and signed in.
Epic browser sign-in alternative is available if embedded login cannot finish.
Automated protocol, UI, and native fixture tests passed. Your personal store
sign-in, actual owned library, and actual store-client launch still need a test.
To track Panther playtime, connect the installed executable in Library and
launch it from there. Historical Steam playtime is shown in Integrations.

Account confirmation uses Supabase's unchanged default email link.
Keep Panther open on this PC and follow the link in a fresh confirmation email.
The browser returns to Panther, which checks and saves the verified session.
If you confirmed after closing the app or on another device, sign in normally
or choose I've confirmed my email in the waiting screen.
Actual Supabase confirmation links passed browser-to-native testing with a
short-lived test account. No email was sent by that test; inbox delivery
has not been verified. No custom SMTP or OTP template is used.

Cloud backups contain actual files from your configured game-save folder.
Backup and restore are manual. The account/cloud tables and private save
bucket have now been created and verified in your Supabase project.
Full cloud upload/restore against your project is not yet verified.

The seven requested download sources remain enabled by default on first start.
Source-based downloads run in Panther; choose release, mirror, and destination.
Some host webpages require a direct link or another mirror.
Supported game archives are prepared and connected to Library automatically.
Automatic installers are enabled for new downloads: recognized Inno Setup
programs receive silent flags; other setup programs open their wizard.
Approve normal Windows administrator prompts when required. Keep Panther open.
Interrupted setup requires an explicit retry. A successful setup exit and an
unambiguous game executable are required before Panther reports Ready.

Settings > Downloads provides speed limits, adapter binding, seeding,
extraction, archive cleanup, desktop shortcuts, and additional trackers.
Changing adapter pauses current transfers. IPv4 DHT uses the selected address;
IPv6 and local peer discovery are disabled with explicit adapter binding.
Settings > Notifications and Content & gameplay control supported preferences.
Achievement tracking, souvenirs, friends/chat, screenshots and emulation
settings from Hydra are not implemented.

No service-role key is included. Store credentials stay on this PC.
See THIRD_PARTY.md and the bundled engine licenses/source for attribution.
''',encoding='utf-8')
archive=release/f'Panther-{version}-windows-x64.zip'
with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as z:
 z.write(destination,'Panther.exe')
 for name in ['START-HERE.txt','build-info.json','THIRD_PARTY.md']:z.write(release/name,name)
 for name in ['aria2','7zip','legendary','licenses']:
  for file in (release/name).rglob('*'):
   if file.is_file():z.write(file,file.relative_to(release))
with zipfile.ZipFile(archive) as z:
 assert z.testzip() is None
 required={'Panther.exe','aria2/aria2c.exe','7zip/7z.exe','7zip/7z.dll','legendary/legendary.exe','legendary/LICENSE','legendary/legendary-0.21.1-source.zip','licenses/Hydra-MIT.txt'}
 assert required.issubset(set(z.namelist()))
 assert not any(n.endswith('.env') or '.dpapi' in n for n in z.namelist())
print(json.dumps({'executable':str(destination),'archive':str(archive),'bytes':archive.stat().st_size,'sha256':info['sha256'],'guiSubsystem':subsystem},indent=2))
