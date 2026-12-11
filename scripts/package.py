#!/usr/bin/env python3
"""Package the self-contained local extension using the VSIX container format."""
from pathlib import Path
from xml.sax.saxutils import escape
import json
import hashlib
import os
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
package = json.loads((ROOT / 'package.json').read_text())
name, version, publisher = (package[key] for key in ('name', 'version', 'publisher'))
output = ROOT / f'{name}-{version}.vsix'
manifest = f'''<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="{escape(name)}" Version="{escape(version)}" Publisher="{escape(publisher)}"/>
    <DisplayName>{escape(package['displayName'])}</DisplayName>
    <Description xml:space="preserve">{escape(package['description'])}</Description>
    <Tags>markdown,cnblogs,simplememory</Tags>
    <Categories>Other</Categories>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="{escape(package['engines']['vscode'])}"/>
      <Property Id="Microsoft.VisualStudio.Code.ExtensionDependencies" Value=""/>
      <Property Id="Microsoft.VisualStudio.Code.ExtensionPack" Value=""/>
      <Property Id="Microsoft.VisualStudio.Code.LocalizedLanguages" Value=""/>
      <Property Id="Microsoft.VisualStudio.Code.EnabledApiProposals" Value=""/>
      <Property Id="Microsoft.VisualStudio.Code.ExecutesCode" Value="true"/>
    </Properties>
    <License>extension/LICENSE</License>
    <Icon>extension/{escape(package['icon'])}</Icon>
  </Metadata>
  <Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation>
  <Dependencies/>
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="extension/{escape(package['icon'])}" Addressable="true"/>
  </Assets>
</PackageManifest>'''
content_types = '''<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="json" ContentType="application/json"/>
  <Default Extension="js" ContentType="application/javascript"/>
  <Default Extension="css" ContentType="text/css"/>
  <Default Extension="html" ContentType="text/html"/>
  <Default Extension="svg" ContentType="image/svg+xml"/>
  <Default Extension="md" ContentType="text/markdown"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="vsixmanifest" ContentType="text/xml"/>
  <Default Extension="txt" ContentType="text/plain"/>
  <Override PartName="/extension/LICENSE" ContentType="text/plain"/>
</Types>'''
files = ['package.json', 'extension.js', 'math-delimiters.js', 'editable-blocks.js', 'editor-provider.js', 'modes.js', 'wallpaper.js', 'mermaid-blocks.js', 'workbench-provider.js', 'browser-launcher.js', 'image-store.js', 'media/browser-bridge.js', 'media/source-text.js',
         'media/workbench.html', 'media/workbench.js', 'media/workbench.css', 'media/activity-icon.svg',
         'media/mermaid.js', 'media/mermaid.css', 'media/vendor/mermaid.min.js', 'media/vendor/mermaid-LICENSE.txt', 'media/vendor/mermaid-version.json',
         'media/preview.css', 'media/preview.js', 'media/editor.css', 'media/editor.js', 'media/cloudscape.png', package['icon'],
         'README.md', 'CHANGELOG.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'examples/示例.md',
         'docs/browser.png', 'docs/workbench.png', 'docs/preview.png', 'docs/preview-dark.png', 'docs/preview-mobile.png', 'docs/math-copy-vscode.png', 'docs/width-control.png', 'docs/editable-vscode.png', 'docs/modes-vscode.png', 'docs/mermaid.png', 'docs/使用指南.md', 'docs/icon-design.md']
temporary = None
try:
    with tempfile.NamedTemporaryFile(dir=ROOT, prefix=f'.{name}-', suffix='.vsix.tmp', delete=False) as stream:
        temporary = Path(stream.name)
    with zipfile.ZipFile(temporary, 'w', zipfile.ZIP_DEFLATED) as archive:
        archive.writestr('extension.vsixmanifest', manifest)
        archive.writestr('[Content_Types].xml', content_types)
        for filename in files:
            archive.write(ROOT / filename, f'extension/{filename}')
    with zipfile.ZipFile(temporary) as archive:
        broken_file = archive.testzip()
        if broken_file:
            raise ValueError(f'安装包校验失败：{broken_file}')
    os.replace(temporary, output)
finally:
    if temporary and temporary.exists():
        temporary.unlink()
print(f'已打包并验证：{output}')
# install.py owns cleanup after the new version is installed and verified.
