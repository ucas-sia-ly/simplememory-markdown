#!/usr/bin/env python3
"""Run SimpleMemory checks; --full adds isolated VS Code and native-preview tests."""
from pathlib import Path
import argparse
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--node', default=os.environ.get('SM_NODE') or shutil.which('node'))
    parser.add_argument('--playwright', default=os.environ.get('SM_PLAYWRIGHT'), help='Playwright module path, if not on the normal Node lookup path')
    parser.add_argument('--code', default='/usr/share/code/code' if Path('/usr/share/code/code').is_file() else shutil.which('code'))
    parser.add_argument('--full', action='store_true', help='Include real VS Code editor/browser integration; requires a desktop display')
    args = parser.parse_args()
    if not args.node:
        parser.error('找不到 Node.js，请使用 --node 指定可执行文件。')
    env = os.environ.copy()
    if args.playwright:
        env['SM_PLAYWRIGHT'] = args.playwright
    directory = Path(tempfile.mkdtemp(prefix='simplememory-check-'))
    env['SM_NATIVE_HTML'] = str(directory / 'native.html')
    env['SM_MATH_NATIVE_HTML'] = str(directory / 'math-native.html')
    completed = []

    def run(label, command, process_env=env):
        log = directory / f'{len(completed)+1:02d}-{label}.log'
        with log.open('w') as stream:
            result = subprocess.run(command, cwd=ROOT, env=process_env, stdout=stream, stderr=subprocess.STDOUT)
        if result.returncode:
            print(f'FAIL {label} ({result.returncode}) — {log}', flush=True)
            print('\n'.join(log.read_text(errors='replace').splitlines()[-35:]), flush=True)
            raise RuntimeError(label)
        completed.append(label)
        print(f'PASS {label}', flush=True)

    try:
        for name in ['modes', 'image-store', 'source-text', 'workbench-state', 'browser-transport', 'editor-refresh', 'save-reliability', 'draft-recovery', 'reading-reliability', 'mermaid']:
            run(name, [args.node, f'tests/{name}.cjs'])
        if args.full:
            native_env = env.copy()
            native_env.pop('ELECTRON_RUN_AS_NODE', None)
            run('native-vscode', [args.code, '--no-sandbox', '--disable-gpu', '--disable-extensions', '--disable-workspace-trust',
                 '--skip-welcome', '--skip-release-notes', f'--user-data-dir={directory}/profile', f'--extensions-dir={directory}/extensions',
                 f'--extensionDevelopmentPath={ROOT}', f'--extensionTestsPath={ROOT}/tests/vscode.cjs'], native_env)
            for key in ['SM_NATIVE_HTML', 'SM_MATH_NATIVE_HTML']:
                if not Path(env[key]).is_file():
                    raise RuntimeError(f'native-vscode 未生成本次夹具 {key}；请用 --code 指定 VS Code 的 Electron 可执行文件')
            # The native checks generate the renderer fixtures used by these tests.
            for name in ['preview', 'width', 'math-copy', 'editor', 'workbench']:
                run(name, [args.node, f'tests/{name}.cjs'])
    except (OSError, RuntimeError) as error:
        print(f'验证未完成：{error}。已通过 {len(completed)} 项；日志保留在 {directory}', file=sys.stderr)
        return 1
    print(f'全部通过：{len(completed)} 项。日志：{directory}', flush=True)
    return 0


if __name__ == '__main__':
    sys.exit(main())
