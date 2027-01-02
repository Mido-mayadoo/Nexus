// Stamps NEXUS's icon and version info into the packaged .exe. electron-builder normally does this with
// rcedit (which needs Wine when building on Linux); ResEdit is pure JavaScript, so it works everywhere.
const fs = require('node:fs');
const path = require('node:path');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;
  const ResEdit = await import('resedit');
  const exe = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`);
  const version = context.packager.appInfo.version;
  const bin = ResEdit.NtExecutable.from(fs.readFileSync(exe));
  const res = ResEdit.NtExecutableResource.from(bin);

  const icons = ResEdit.Data.IconFile.from(fs.readFileSync(path.join(context.packager.projectDir, 'build', 'icon.ico'))).icons.map((i) => i.data);
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  const groupId = groups.length ? groups[0].id : 101;
  const lang = groups.length ? groups[0].lang : 1033;
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, groupId, lang, icons);

  const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0];
  if (vi) {
    const parts = version.split('.').map((n) => parseInt(n, 10) || 0);
    vi.setFileVersion(parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, 0, lang);
    vi.setProductVersion(parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, 0, lang);
    vi.setStringValues({ lang, codepage: 1200 }, {
      FileDescription: 'NEXUS — personal planner', ProductName: 'NEXUS', CompanyName: 'NEXUS', LegalCopyright: 'Copyright © 2026 NEXUS',
      OriginalFilename: 'NEXUS.exe', InternalName: 'NEXUS', FileVersion: version, ProductVersion: version,
    });
    vi.outputToResourceEntries(res.entries);
  }
  res.outputResource(bin);
  fs.writeFileSync(exe, Buffer.from(bin.generate()));
  console.log(`  • stamped icon and version ${version} into ${path.basename(exe)}`);
};
