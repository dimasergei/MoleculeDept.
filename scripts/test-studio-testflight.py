#!/usr/bin/env python3
"""Offline checks for release boundaries, signing commands, and key cleanup."""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import plistlib
import stat
import tempfile
import unittest
from unittest.mock import patch
from types import SimpleNamespace

spec = importlib.util.spec_from_file_location('release', Path(__file__).with_name('studio-testflight.py'))
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)
PEM = '-----BEGIN PRIVATE KEY-----\nU1lOVEhFVElDVEVTVEtFWQ==\n-----END PRIVATE KEY-----'
HELP = 'app-store-connect testFlightInternalTestingOnly manageAppVersionAndBuildNumber -authenticationKeyPath -authenticationKeyID -authenticationKeyIssuerID -allowProvisioningUpdates'


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.environment = patch.dict(os.environ, {
            'RUNNER_TEMP': self.temp.name, 'GITHUB_RUN_ID': '1234', 'GITHUB_RUN_ATTEMPT': '1',
            'GITHUB_ACTIONS': 'true', 'GITHUB_EVENT_NAME': 'workflow_dispatch',
            'PURE_TESTFLIGHT_BUILD_NUMBER': '6', 'GITHUB_STEP_SUMMARY': str(Path(self.temp.name) / 'summary'),
            'ASC_API_KEY_ID': 'TESTKEY123', 'ASC_API_ISSUER_ID': '11111111-1111-4111-8111-111111111111',
            'ASC_API_PRIVATE_KEY': PEM}, clear=True)
        self.environment.start()
        self.addCleanup(self.environment.stop)
        self.commands = []
        self.failure = None
        self.archive_bundle = release.BUNDLE_ID

    def process(self, args, **kwargs):
        self.commands.append(args)
        self.assertFalse(set(release.SECRET_NAMES) & set(kwargs['env']))
        self.assertNotIn(PEM, ' '.join(args))
        text = ''
        if args == ['xcodebuild', '-version']:
            text = 'Xcode 26.3\nBuild version 17C52\n'
        elif args[0] == 'xcrun':
            text = '26.2\n'
        elif '-help' in args:
            text = HELP
        elif '-showBuildSettings' in args:
            self.assertEqual(kwargs['stderr'], release.subprocess.PIPE)
            text = json.dumps([{'target': 'PureStudio', 'buildSettings': {
                'PRODUCT_BUNDLE_IDENTIFIER': release.BUNDLE_ID, 'CODE_SIGN_STYLE': 'Automatic',
                'TARGETED_DEVICE_FAMILY': '1', 'MARKETING_VERSION': '1.0.5'}}])
        elif args[-1] == 'archive':
            self.verify_archive(args)
        elif '-exportArchive' in args:
            self.verify_export(args)
        return SimpleNamespace(returncode=1 if self.failure and self.failure in args else 0, stdout=text, stderr='ordinary Xcode diagnostic')

    def verify_archive(self, args):
        self.assertNotIn('-authenticationKeyPath', args)
        self.assertNotIn('-allowProvisioningUpdates', args)
        self.assertIn('CODE_SIGN_IDENTITY=-', args)
        self.assertIn('AD_HOC_CODE_SIGNING_ALLOWED=YES', args)
        self.assertIn('DEVELOPMENT_TEAM=' + release.TEAM_ID, args)
        self.assertNotIn('CODE_SIGNING_ALLOWED=NO', args)
        app = Path(args[args.index('-archivePath') + 1]) / 'Products/Applications/PureStudio.app'
        app.mkdir(parents=True)
        with (app / 'Info.plist').open('wb') as handle:
            plistlib.dump({'CFBundleIdentifier': self.archive_bundle, 'CFBundleShortVersionString': '1.0.5',
                          'CFBundleVersion': '6', 'UIDeviceFamily': [1]}, handle)

    def verify_export(self, args):
        key = Path(args[args.index('-authenticationKeyPath') + 1])
        self.assertEqual(key.read_text(), PEM + '\n')
        self.assertEqual(stat.S_IMODE(key.stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(key.parent.stat().st_mode), 0o700)
        with Path(args[args.index('-exportOptionsPlist') + 1]).open('rb') as handle:
            options = plistlib.load(handle)
        self.assertEqual(options['method'], 'app-store-connect')
        self.assertEqual(options['destination'], 'upload')
        self.assertIs(options['testFlightInternalTestingOnly'], True)
        self.assertIs(options['manageAppVersionAndBuildNumber'], True)
        self.assertEqual(options['teamID'], release.TEAM_ID)
        self.assertEqual(options['signingStyle'], 'automatic')
        self.assertNotIn('signingCertificate', options)
        self.assertIn('-allowProvisioningUpdates', args)

    def test_archive_then_upload_signing_boundary_and_cleanup(self):
        with patch.object(release.subprocess, 'run', side_effect=self.process), contextlib.redirect_stdout(io.StringIO()) as output:
            release.archive()
            self.assertFalse(list(release.release_directory().glob('*.p8')))
            release.upload()
        self.assertFalse(release.release_directory().exists())
        self.assertNotIn(PEM, output.getvalue())
        summary = Path(os.environ['GITHUB_STEP_SUMMARY']).read_text()
        self.assertIn(release.APP_ID, summary)
        self.assertIn('processing', summary)
        self.assertNotIn(PEM, summary)
        self.assertIn(f'[Open App Store Connect](https://appstoreconnect.apple.com/apps/{release.APP_ID}/distribution)', summary)
        self.assertNotIn(os.environ['ASC_API_ISSUER_ID'], summary)
        self.assertNotIn('/teams/', summary)
        self.assertEqual(sum('-exportArchive' in command for command in self.commands), 1)

    def test_failed_export_cleans_key_and_does_not_retry_or_claim_success(self):
        self.failure = '-exportArchive'
        with patch.object(release.subprocess, 'run', side_effect=self.process), contextlib.redirect_stdout(io.StringIO()):
            release.archive()
            with self.assertRaises(release.ReleaseError):
                release.upload()
        self.assertFalse(release.release_directory().exists())
        self.assertFalse(Path(os.environ['GITHUB_STEP_SUMMARY']).exists())
        self.assertEqual(sum('-exportArchive' in command for command in self.commands), 1)

    def test_invalid_key_is_not_exported_and_temporary_files_are_removed(self):
        with patch.object(release.subprocess, 'run', side_effect=self.process), contextlib.redirect_stdout(io.StringIO()):
            release.archive()
            os.environ['ASC_API_PRIVATE_KEY'] = 'invalid-secret-never-print'
            with self.assertRaises(release.ReleaseError) as caught:
                release.upload()
        self.assertNotIn('invalid-secret-never-print', str(caught.exception))
        self.assertFalse(release.release_directory().exists())
        self.assertFalse(any('-exportArchive' in command for command in self.commands))

    def test_wrong_archive_identity_stops_before_key_creation(self):
        self.archive_bundle = 'wrong.bundle'
        with patch.object(release.subprocess, 'run', side_effect=self.process), contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaises(release.ReleaseError):
                release.archive()
        self.assertFalse(list(release.release_directory().glob('*.p8')))
        self.assertFalse(any('-exportArchive' in command for command in self.commands))
        release.cleanup()

    def test_build_input_is_not_a_shell_or_xcode_argument(self):
        for value in ('0', '-1', '05', '10000', '5\narchive', '5; echo unsafe', '$(unsafe)', ''):
            with self.subTest(value=value), self.assertRaises(release.ReleaseError):
                release.build_number(value)
        self.assertEqual(release.build_number('5'), '5')
        self.assertEqual(release.build_number('9999'), '9999')

    def test_xcode_sdk_and_internal_only_support_are_required(self):
        for outputs in (['Xcode 16.4\n'], ['Xcode 26.3\n', '18.5'], ['Xcode 26.3\n', '26.2', HELP.replace('testFlightInternalTestingOnly', '')]):
            with self.subTest(outputs=outputs), patch.object(release, 'run', side_effect=outputs), self.assertRaises(release.ReleaseError):
                release.check_toolchain()

    def test_non_manual_upload_and_unsafe_cleanup_are_rejected(self):
        os.environ['GITHUB_EVENT_NAME'] = 'push'
        with self.assertRaises(release.ReleaseError):
            release.upload()
        os.environ['GITHUB_RUN_ID'] = '../escape'
        with self.assertRaises(release.ReleaseError):
            release.cleanup()

    def codemagic(self, **changes):
        for name in ('RUNNER_TEMP', 'GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT', 'GITHUB_ACTIONS', 'GITHUB_EVENT_NAME', 'GITHUB_STEP_SUMMARY'):
            os.environ.pop(name, None)
        os.environ.update({'CM_BUILD_ID': '694d7f0c2b1e4a0012ab34cd', 'CM_BRANCH': 'main', 'CM_TRIGGER_SOURCE': 'api',
                           'CM_PULL_REQUEST': 'false', **changes})
        temp = patch.object(release.tempfile, 'gettempdir', return_value=self.temp.name)
        temp.start()
        self.addCleanup(temp.stop)

    def test_codemagic_archive_and_upload_keep_the_same_boundary(self):
        self.codemagic()
        with patch.object(release.subprocess, 'run', side_effect=self.process), contextlib.redirect_stdout(io.StringIO()) as output:
            release.archive()
            self.assertFalse(list(release.release_directory().glob('*.p8')))
            release.upload()
        self.assertFalse(release.release_directory().exists())
        self.assertNotIn(PEM, output.getvalue())
        self.assertEqual(sum('-exportArchive' in command for command in self.commands), 1)

    def test_codemagic_upload_needs_a_hand_started_build_of_main(self):
        for change in ({'CM_TRIGGER_SOURCE': 'webhook'}, {'CM_TRIGGER_SOURCE': 'schedule'}, {'CM_TRIGGER_SOURCE': ''},
                       {'CM_BRANCH': 'claude/feature'}, {'CM_PULL_REQUEST': 'true'}):
            self.codemagic(**change)
            with self.subTest(change=change), patch.object(release.subprocess, 'run') as process, self.assertRaises(release.ReleaseError):
                release.upload()
            process.assert_not_called()
        self.codemagic(CM_BUILD_ID='../escape-attempt')
        with self.assertRaises(release.ReleaseError):
            release.cleanup()

    def test_codemagic_workflows_are_manual_and_only_the_upload_gets_the_key(self):
        config = (release.ROOT / 'codemagic.yaml').read_text()
        for word in ('triggering:', 'artifacts:', 'publishing:', 'cache:'):
            self.assertNotIn(word, config)
        check, upload = config.split('  iphone-testflight:', 1)
        self.assertNotIn('groups:', check)
        self.assertNotIn('--upload', check)
        self.assertIn('- testflight', upload)
        self.assertIn('--upload', upload)
        for secret in release.SECRET_NAMES:
            self.assertNotIn(secret + ':', config)

    def test_workflow_is_manual_restricted_and_never_exports_private_artifacts(self):
        workflow = (release.ROOT / '.github/workflows/studio-testflight.yml').read_text()
        self.assertIn('on:\n  workflow_dispatch:', workflow)
        for trigger in ('push:', 'pull_request:', 'pull_request_target:', 'workflow_run:', 'schedule:'):
            self.assertNotIn(trigger, workflow)
        self.assertIn('permissions:\n  contents: read', workflow)
        self.assertIn('github.event.repository.default_branch', workflow)
        self.assertIn('environment: testflight', workflow)
        self.assertIn('cancel-in-progress: false', workflow)
        self.assertIn('if: always()', workflow)
        self.assertNotIn('upload-artifact', workflow)
        before_export, export_step = workflow.split('      - name: Cloud-sign', 1)
        self.assertNotIn('secrets.', before_export)
        for secret in release.SECRET_NAMES:
            self.assertIn('${{ secrets.' + secret + ' }}', export_step)


if __name__ == '__main__':
    unittest.main()
