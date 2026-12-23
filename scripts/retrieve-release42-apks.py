"""Read only the exact verified v42 Actions artifacts and validate original bytes.

This runs exclusively in the release workflow; expired/missing artifacts fail
closed. Never acquire a replacement baseline or use a newly signed old version.
"""
import hashlib
import io
import json
import subprocess
import zipfile
from pathlib import Path

REPO = 'lami216/Contamobile'
RUN = 51182437517
HEAD = '95b22a76e3f650fd464e5e3d78ea274e23ab44bd'
BRANCH = 'release/alkarna-android-41-20261221'
APK = 'alkarna-1.0.41-v42.apk'
DIGESTS = {
    27: '174da0f4e076250cda7aa436f9b776d1b6bebd5c60a6cd543d5702b9ac4a55e3',
    39: 'bca79ebb844ac18c65ea8ece27dc4cc3ee1aee8e5e60bae025143fb11bbe2b4d',
    40: '9f23f6fad34d8ee408b9e57bf5beaa893602ce7171a072a209fb33233fe4e58f',
    41: '0d49b0e16ccfe5e19bc72ea15c533556e845a340fbbc13c348ba8e8079b2991a',
    42: '4924212e1482a2235b441e4a57ca3c632b7f7eced20e999033e6111e00d8aa00',
}
INPUTS = (17600081563, 'release42-v42-signed-build-inputs-attempt-1', '1116a952316c4609bd817d3bad6e78fcd49e01cdb9b390ebad5866e3acdd6485')
VERIFIED = (17601307350, 'release42-v42-verified-update', '80c34d08b098271fa4e95ce4b4bb5eb232e45182673512c5812b4fe74f8e3148')


def sha(data):
    return hashlib.sha256(data).hexdigest()


def api(path):
    return subprocess.check_output(['gh', 'api', f'repos/{REPO}/{path}'])


def validated_baselines(fetch=api):
    run = json.loads(fetch(f'actions/runs/{RUN}'))
    assert run['head_sha'] == HEAD and run['head_branch'] == BRANCH and run['conclusion'] == 'success' and int(run['run_attempt']) == 3
    artifacts = json.loads(fetch(f'actions/runs/{RUN}/artifacts?per_page=100'))['artifacts']

    def archive(identity):
        identifier, name, digest = identity
        found = [a for a in artifacts if a['id'] == identifier and a['name'] == name and not a['expired']]
        assert len(found) == 1 and found[0]['digest'] == 'sha256:' + digest
        payload = fetch(f'actions/artifacts/{identifier}/zip')
        assert sha(payload) == digest, f'Archive SHA256 mismatch: {name}'
        return zipfile.ZipFile(io.BytesIO(payload))

    with archive(INPUTS) as inputs, archive(VERIFIED) as verified:
        manifest = json.loads(inputs.read('inputs.json'))
        proof = json.loads(verified.read('verification.json'))
        assert manifest == proof['inputs'] and manifest['schema'] == 'alkarna-release42-signed-inputs-v1'
        assert manifest['sourceHead'] == HEAD and int(manifest['runId']) == RUN
        assert manifest['versionCode'] == 42 and manifest['versionName'] == '1.0.41'
        assert manifest['applicationId'] == 'mr.alkarna.mobile.approved' and manifest['signingCertificateSha256'] == 'a696960cb0e62dc311287331500a2a0b459bff8a0188c8d9ab55edbdaddd1fd2'
        assert manifest['buildAttempt'] == 1 and manifest['files']['app-release-androidTest.apk'] == 'e0606fa29732733ef266f73edde09abe19814add835ac27fb23280c04a9c013a'
        results = proof['results']
        assert len(results) == 5 and sum(r['mode'] == 'native' and r['nativeTestCount'] == 75 for r in results) == 1
        assert {int(r['baseline']) for r in results if r['mode'] == 'upgrade'} == {27, 39, 40, 41}
        for result in results:
            assert result['schema'] == 'alkarna-release42-android-result-v1' and result['passed']
            assert result['sourceHead'] == HEAD and int(result['runId']) == RUN
            assert result['applicationId'] == manifest['applicationId'] and result['versionCode'] == 42 and result['versionName'] == '1.0.41' and result['signingCertificateSha256'] == manifest['signingCertificateSha256']
            assert result['buildAttempt'] == 1 and result['runAttempt'] == (3 if result['mode'] == 'native' else 1)
            assert result['candidateSha256'] == DIGESTS[42] and result['testApkSha256'] == manifest['files']['app-release-androidTest.apk']
            if result['mode'] == 'upgrade':
                assert len(result['checks']) == 8 and all(c['passed'] and int(c['baseline']) == int(result['baseline']) for c in result['checks'])
                assert {(c['activation'], c['phase']) for c in result['checks']} == {(kind, phase) for kind in ('temporary', 'perpetual') for phase in ('before', 'after', 'cold-restart', 'repeat-after')}
        original_apks = {}
        for version, digest in DIGESTS.items():
            filename = APK if version == 42 else f'baseline-v{version}.apk'
            payload = (verified if version == 42 else inputs).read(filename)
            assert sha(payload) == digest == manifest['files'][filename]
            original_apks[version] = payload
        # The earlier run may retain nested provenance; do not substitute hashes.
        provenance = manifest['originals'][:]
        assert {int(p['versionCode']) for p in provenance} == {27, 39, 40, 41}
        assert all(p['sha256'] == DIGESTS[int(p['versionCode'])] for p in provenance)
        provenance.append({'versionCode': 42, 'runId': RUN, 'sourceHead': HEAD, 'artifactId': VERIFIED[0], 'sha256': DIGESTS[42]})
        return original_apks, provenance


def main():
    original_apks, provenance = validated_baselines()
    output = Path('build-release43')
    output.mkdir(exist_ok=False)
    for version, payload in original_apks.items():
        (output / f'baseline-v{version}.apk').write_bytes(payload)
    (output / 'originals.json').write_text(json.dumps(provenance, indent=2) + '\n', encoding='utf-8')
    print(f'Verified exact original APKs {list(original_apks)} from source {HEAD} and successful run {RUN}; v42 SHA256={DIGESTS[42]}')


if __name__ == '__main__':
    main()
