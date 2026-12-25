#!/usr/bin/env python3
"""Manual release runner for GitHub Actions or Codemagic. Uses Apple's xcodebuild; no third-party signer."""
import argparse
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import signal
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
PROJECT, SCHEME = 'ios/PureStudio.xcodeproj', 'PureStudio'
TEAM_ID, BUNDLE_ID, APP_ID = 'JXGK75QJKF', 'com.getpurelabs.Pure', '6841474194'
SECRET_NAMES = ('ASC_API_PRIVATE_KEY', 'ASC_API_KEY_ID', 'ASC_API_ISSUER_ID')


class ReleaseError(Exception):
    pass


def require(condition, message):
    if not condition:
        raise ReleaseError(message)


def run(args, capture=True, json_output=False):
    # Build subprocesses must never inherit the private PEM from the step.
    child_env = {key: value for key, value in os.environ.items() if key not in SECRET_NAMES}
    result = subprocess.run(args, cwd=ROOT, env=child_env, text=True,
                            stdout=subprocess.PIPE if capture else None,
                            stderr=subprocess.PIPE if json_output else subprocess.STDOUT, check=False)
    if result.returncode and json_output:
        diagnostic = result.stderr or ''
        for name in SECRET_NAMES:
            for value in os.environ.get(name, '').splitlines():
                if value:
                    diagnostic = diagnostic.replace(value, '[redacted]')
        print(diagnostic[-4000:], file=sys.stderr)
    require(result.returncode == 0, f'{args[0]} failed. Review the build diagnostics; no upload retry was attempted.')
    return result.stdout or ''


def build_number(value):
    require(isinstance(value, str) and re.fullmatch(r'[1-9][0-9]{0,3}', value),
            'Build number must be an integer from 1 to 9999, without leading zeros.')
    return value


def check_toolchain():
    version = run(['xcodebuild', '-version'])
    found = re.search(r'^Xcode (\d+)(?:\.\d+)*\s*$', version, re.MULTILINE)
    require(found is not None and int(found.group(1)) >= 26, 'Use Xcode 26 or later for App Store Connect uploads.')
    sdk = run(['xcrun', '--sdk', 'iphoneos', '--show-sdk-version']).strip()
    require(re.fullmatch(r'\d+(?:\.\d+)*', sdk) and int(sdk.split('.')[0]) >= 26,
            'The selected Xcode must include the iOS 26 or later SDK.')
    help_text = run(['xcodebuild', '-help'])
    for option in ('app-store-connect', 'testFlightInternalTestingOnly', 'manageAppVersionAndBuildNumber',
                   '-authenticationKeyPath', '-authenticationKeyID', '-authenticationKeyIssuerID', '-allowProvisioningUpdates'):
        require(option in help_text, f'Xcode does not advertise required export support: {option}.')
    return version.splitlines()[0], sdk


def check_project():
    output = run(['xcodebuild', '-project', PROJECT, '-scheme', SCHEME, '-configuration', 'Release',
                  '-sdk', 'iphoneos', '-showBuildSettings', '-json'], json_output=True)
    try:
        rows = [row['buildSettings'] for row in json.loads(output) if row.get('target') == SCHEME]
        require(len(rows) == 1, 'The shared PureStudio scheme must have exactly one app target.')
        settings = rows[0]
    except (ValueError, KeyError, TypeError):
        raise ReleaseError('Could not read the app build settings.') from None
    require(settings.get('PRODUCT_BUNDLE_IDENTIFIER') == BUNDLE_ID, 'Bundle ID differs from the existing App Store Connect app.')
    require(settings.get('CODE_SIGN_STYLE') == 'Automatic', 'The app target must use automatic signing.')
    require(str(settings.get('TARGETED_DEVICE_FAMILY')) == '1', 'This release is for the iPhone target only.')
    version = settings.get('MARKETING_VERSION', '')
    require(re.fullmatch(r'\d+\.\d+\.\d+', version), 'Set a three-part MARKETING_VERSION in the project.')
    return version


def on_codemagic():
    return os.environ.get('GITHUB_ACTIONS') != 'true' and bool(os.environ.get('CM_BUILD_ID'))


def release_directory():
    if on_codemagic():
        runner_temp, run = tempfile.gettempdir(), os.environ['CM_BUILD_ID']
        require(re.fullmatch(r'[A-Za-z0-9-]{8,64}', run), 'Missing Codemagic build identity.')
    else:
        runner_temp = os.environ.get('RUNNER_TEMP', '')
        run_id, attempt = os.environ.get('GITHUB_RUN_ID', ''), os.environ.get('GITHUB_RUN_ATTEMPT', '')
        require(runner_temp and Path(runner_temp).is_dir(), 'RUNNER_TEMP must be an existing runner directory.')
        require(re.fullmatch(r'\d+', run_id) and re.fullmatch(r'\d+', attempt), 'Missing GitHub run identity.')
        run = f'{run_id}-{attempt}'
    parent = Path(runner_temp).resolve()
    target = parent / f'pure-studio-testflight-{run}'
    require(not target.is_symlink() and target.resolve().parent == parent, 'Unsafe temporary release path.')
    return target


def cleanup():
    target = release_directory()
    if target.exists():
        shutil.rmtree(target)


def check_archive(directory, version, seed):
    app = directory / 'PureStudio.xcarchive' / 'Products' / 'Applications' / 'PureStudio.app'
    try:
        with (app / 'Info.plist').open('rb') as handle:
            info = plistlib.load(handle)
    except (OSError, ValueError):
        raise ReleaseError('The archive does not contain the expected iPhone app.') from None
    require(info.get('CFBundleIdentifier') == BUNDLE_ID and info.get('CFBundleShortVersionString') == version
            and info.get('CFBundleVersion') == seed, 'Archived bundle identity or version differs from the requested release.')
    require(info.get('UIDeviceFamily') == [1], 'The archive must target iPhone only.')
    run(['codesign', '--verify', '--strict', str(app)], capture=False)


def archive():
    seed = build_number(os.environ.get('PURE_TESTFLIGHT_BUILD_NUMBER', '6'))
    xcode, sdk = check_toolchain()
    version = check_project()
    directory = release_directory()
    require(not directory.exists(), 'A release directory already exists for this attempt.')
    directory.mkdir(mode=0o700)
    print(f'Archiving Molecule Dept. {version}, build seed {seed}, with {xcode} / iOS SDK {sdk}.', flush=True)
    # Ad-hoc signature is a local archive preparation step, not an installable
    # development/ad-hoc distribution build. Apple cloud export replaces it.
    run(['xcodebuild', '-quiet', '-hideShellScriptEnvironment', '-project', PROJECT, '-scheme', SCHEME,
         '-configuration', 'Release', '-sdk', 'iphoneos', '-destination', 'generic/platform=iOS',
         '-archivePath', str(directory / 'PureStudio.xcarchive'), '-derivedDataPath', str(directory / 'DerivedData'),
         f'DEVELOPMENT_TEAM={TEAM_ID}', 'CODE_SIGN_STYLE=Automatic', 'CODE_SIGN_IDENTITY=-',
         'AD_HOC_CODE_SIGNING_ALLOWED=YES', f'CURRENT_PROJECT_VERSION={seed}', 'archive'], capture=False)
    check_archive(directory, version, seed)
    (directory / 'release.json').write_text(json.dumps({'version': version, 'seed': seed}))


def export_options():
    # Xcode advances a used/nonincrementing seed against App Store Connect.
    return {'method': 'app-store-connect', 'destination': 'upload', 'teamID': TEAM_ID,
            'signingStyle': 'automatic', 'testFlightInternalTestingOnly': True,
            'manageAppVersionAndBuildNumber': True, 'uploadSymbols': True, 'stripSwiftSymbols': True}


def write_key(directory):
    key_id, issuer = (os.environ.get(name, '').strip() for name in SECRET_NAMES[1:])
    private_key = os.environ.get('ASC_API_PRIVATE_KEY', '').strip().replace('\r\n', '\n')
    require(re.fullmatch(r'[A-Z0-9]{10}', key_id), 'Set ASC_API_KEY_ID in the testflight environment.')
    require(re.fullmatch(r'[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}', issuer),
            'Set the Team API issuer UUID in ASC_API_ISSUER_ID.')
    require(len(private_key) < 16384 and re.fullmatch(r'-----BEGIN PRIVATE KEY-----\n[A-Za-z0-9+/=\n]+\n-----END PRIVATE KEY-----', private_key),
            'ASC_API_PRIVATE_KEY must contain the original multiline .p8 file, including its PEM header and footer.')
    key_path = directory / f'AuthKey_{key_id}.p8'
    fd = os.open(key_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w') as handle:
        handle.write(private_key + '\n')
    run(['openssl', 'pkey', '-in', str(key_path), '-noout'])
    return ['-allowProvisioningUpdates', '-authenticationKeyPath', str(key_path),
            '-authenticationKeyID', key_id, '-authenticationKeyIssuerID', issuer]


def require_manual_release():
    if on_codemagic():
        # Codemagic reports a build started by hand as "api"; webhooks and schedules differ.
        require(os.environ.get('CM_TRIGGER_SOURCE') == 'api' and os.environ.get('CM_BRANCH') == 'main'
                and os.environ.get('CM_PULL_REQUEST', 'false') != 'true',
                'Upload is available only from a Codemagic build of main that was started by hand.')
        return
    require(os.environ.get('GITHUB_ACTIONS') == 'true' and os.environ.get('GITHUB_EVENT_NAME') == 'workflow_dispatch',
            'Upload is available only through the manual GitHub or Codemagic TestFlight workflow.')


def upload():
    require_manual_release()
    directory = release_directory()
    try:
        metadata = json.loads((directory / 'release.json').read_text())
        check_archive(directory, metadata['version'], build_number(metadata['seed']))
        auth_args = write_key(directory)
        options = directory / 'ExportOptions.plist'
        with options.open('wb') as handle:
            plistlib.dump(export_options(), handle)
        print('Exporting with automatic cloud signing and uploading to internal TestFlight.', flush=True)
        run(['xcodebuild', '-quiet', '-exportArchive', '-archivePath', str(directory / 'PureStudio.xcarchive'),
             '-exportPath', str(directory / 'export'), '-exportOptionsPlist', str(options), *auth_args], capture=False)
        summary = ('## Internal TestFlight upload accepted\n\n'
                   f'- App: Molecule Dept. (`{APP_ID}`)\n- Bundle: `{BUNDLE_ID}`\n'
                   f'- Version: `{metadata["version"]}`; archive build seed: `{metadata["seed"]}`\n'
                   '- Xcode manages the final increasing build number; confirm it in TestFlight.\n'
                   '- Apple processing and internal-group availability still need confirmation.\n'
                   f'- [Open App Store Connect](https://appstoreconnect.apple.com/apps/{APP_ID}/distribution)\n')
        if os.environ.get('GITHUB_STEP_SUMMARY'):
            with open(os.environ['GITHUB_STEP_SUMMARY'], 'a') as handle:
                handle.write(summary)
        print('Upload accepted by Xcode. Check processing and the final build number in TestFlight.', flush=True)
    finally:
        cleanup()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_mutually_exclusive_group(required=True)
    for name in ('check', 'archive', 'upload', 'cleanup'):
        actions.add_argument('--' + name, action='store_true')
    args = parser.parse_args()
    if args.check:
        xcode, sdk = check_toolchain()
        print(f'Validated {xcode}, iOS SDK {sdk}, {BUNDLE_ID}, version {check_project()}. No upload performed.')
    elif args.archive:
        archive()
    elif args.upload:
        upload()
    else:
        cleanup()


if __name__ == '__main__':
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    try:
        main()
    except (ReleaseError, OSError, ValueError, KeyError) as error:
        print('TestFlight release stopped: ' + str(error), file=sys.stderr)
        sys.exit(1)
