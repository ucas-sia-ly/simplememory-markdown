#!/usr/bin/env python3
"""安装并核实当前版本，然后仅清理本插件的旧版本。只依赖 Python 标准库。"""
from pathlib import Path
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def identity(manifest):
    return f"{manifest.get('publisher', '')}.{manifest.get('name', '')}".lower()


def package_manifest(path):
    with zipfile.ZipFile(path) as archive:
        broken_file = archive.testzip()
        if broken_file:
            raise ValueError(f'安装包校验失败：{broken_file}')
        return json.loads(archive.read('extension/package.json'))


def atomic_json(path, value):
    temporary = None
    try:
        with tempfile.NamedTemporaryFile('w', encoding='utf-8', dir=path.parent,
                                         prefix=f'.{path.name}.', delete=False) as stream:
            temporary = Path(stream.name)
            json.dump(value, stream, ensure_ascii=False, indent=2)
            stream.write('\n')
        if path.exists():
            temporary.chmod(path.stat().st_mode & 0o777)
        os.replace(temporary, path)
    finally:
        if temporary and temporary.exists():
            temporary.unlink()


def verify_install(extensions_dir, extension_id, version):
    registry = read_json(extensions_dir / 'extensions.json')
    if not isinstance(registry, list):
        raise ValueError('VS Code 扩展注册表格式不正确。')
    for entry in registry:
        if entry.get('identifier', {}).get('id', '').lower() != extension_id:
            continue
        if entry.get('version') != version:
            continue
        relative = entry.get('relativeLocation')
        if not isinstance(relative, str) or Path(relative).name != relative:
            raise ValueError('扩展注册表中的安装目录不符合预期，停止清理。')
        location = extensions_dir / relative
        if location.is_symlink() or location.resolve().parent != extensions_dir:
            raise ValueError('安装目录不在指定扩展根目录内，停止清理。')
        installed = read_json(location / 'package.json')
        if identity(installed) != extension_id or installed.get('version') != version:
            raise ValueError('注册版本与已安装文件不一致，停止清理。')
        return location
    raise ValueError(f'未在扩展注册表中找到 {extension_id}@{version}，停止清理。')


def cleanup_old_versions(extensions_dir, extension_id, version, name):
    # 在任何删除操作前读取、验证清理范围和 obsolete 格式。
    old_directories = []
    for directory in extensions_dir.iterdir():
        if directory.is_symlink() or not directory.is_dir():
            continue
        manifest_path = directory / 'package.json'
        if not manifest_path.is_file() or manifest_path.is_symlink():
            continue
        try:
            manifest = read_json(manifest_path)
        except (OSError, ValueError):
            continue
        if (identity(manifest) == extension_id and manifest.get('version')
                and manifest.get('version') != version):
            old_directories.append(directory)

    obsolete_path = extensions_dir / '.obsolete'
    obsolete = read_json(obsolete_path) if obsolete_path.exists() else {}
    if not isinstance(obsolete, dict):
        raise ValueError('.obsolete 格式不正确，停止清理。')
    if obsolete_path.is_symlink():
        raise ValueError('.obsolete 是符号链接，停止清理。')

    old_packages = []
    for path in ROOT.glob(f'{name}-*.vsix'):
        if path.is_symlink() or not path.is_file():
            continue
        try:
            manifest = package_manifest(path)
        except (OSError, ValueError, KeyError, zipfile.BadZipFile):
            continue
        if (identity(manifest) == extension_id and manifest.get('version')
                and manifest.get('version') != version):
            old_packages.append(path)

    removed = []
    for directory in old_directories:
        # 删除前再次核实身份和边界，避免误删其他扩展。
        if directory.is_symlink() or directory.resolve().parent != extensions_dir:
            raise ValueError(f'扩展目录位置发生变化，停止清理：{directory}')
        manifest = read_json(directory / 'package.json')
        if identity(manifest) != extension_id or manifest.get('version') == version:
            raise ValueError(f'扩展目录身份发生变化，停止清理：{directory}')
        shutil.rmtree(directory)
        removed.append(directory.name)
        print(f'已清理旧版目录：{directory.name}', flush=True)

    # 仅删除上面已经由 package.json 核实并成功移除的目录标记。
    if any(key in obsolete for key in removed):
        # 重读以尽量保留 VS Code 在安装期间新增的其他扩展标记。
        latest_obsolete = read_json(obsolete_path)
        if not isinstance(latest_obsolete, dict):
            raise ValueError('.obsolete 格式发生变化，无法更新旧版标记。')
        for key in removed:
            latest_obsolete.pop(key, None)
        atomic_json(obsolete_path, latest_obsolete)

    for path in old_packages:
        manifest = package_manifest(path)
        if (path.is_symlink() or identity(manifest) != extension_id
                or manifest.get('version') == version):
            raise ValueError(f'旧版安装包身份发生变化，停止清理：{path.name}')
        path.unlink()
        print(f'已清理旧版安装包：{path.name}', flush=True)
    if not old_directories and not old_packages:
        print('没有需要清理的本插件旧版本。', flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--extensions-dir', type=Path,
                        default=Path.home() / '.vscode' / 'extensions',
                        help='VS Code 扩展目录，可指定临时目录进行隔离安装')
    parser.add_argument('--user-data-dir', type=Path,
                        help='可选的独立 VS Code 用户数据目录')
    parser.add_argument('--code', default='code', help='VS Code 命令，默认 code')
    args = parser.parse_args()
    try:
        manifest = read_json(ROOT / 'package.json')
        name, version = manifest['name'], manifest['version']
        extension_id = identity(manifest)
        vsix = ROOT / f'{name}-{version}.vsix'
        if not vsix.is_file():
            raise ValueError(f'找不到当前安装包：{vsix}\n请先运行 python3 scripts/package.py。')
        packaged = package_manifest(vsix)
        if identity(packaged) != extension_id or packaged.get('version') != version:
            raise ValueError('安装包身份或版本与源码不一致，请重新打包。')
        extensions_dir = args.extensions_dir.expanduser().resolve()
        command = [args.code, '--extensions-dir', str(extensions_dir)]
        if args.user_data_dir:
            command.extend(['--user-data-dir', str(args.user_data_dir.expanduser().resolve())])
        command.extend(['--install-extension', str(vsix), '--force'])
        print(f'正在安装 {extension_id}@{version}……', flush=True)
        subprocess.run(command, check=True)
        installed_dir = verify_install(extensions_dir, extension_id, version)
        print(f'已验证新版安装和注册：{installed_dir.name}', flush=True)
        cleanup_old_versions(extensions_dir, extension_id, version, name)
        print('更新完成。请在 VS Code 中执行“Developer: Reload Window”加载新版。', flush=True)
        return 0
    except (OSError, ValueError, KeyError, TypeError, zipfile.BadZipFile,
            subprocess.CalledProcessError) as error:
        print(f'安装或验证未完成：{error}\n已停止后续清理；当前新版不会被卸载。', file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
