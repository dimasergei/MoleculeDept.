import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('public_site_health', Path(__file__).resolve().parents[1] / 'scripts/check-public-site.py')
health = importlib.util.module_from_spec(spec)
spec.loader.exec_module(health)


class PublicSiteHealthTests(unittest.TestCase):
    def fixture(self, page=None, robots=None, missing_status=404, resource_status=200, slash_status=200):
        calls = []
        origin = health.ORIGIN
        source = page or '''<!doctype html><html><head><title>Public documentation</title><meta name="description" content="An original documentation page"><link rel="canonical" href="https://getpurelabs.com/"><script type="application/ld+json">{"@type":"WebPage"}</script></head><body><main><h1>Documentation</h1><img src="/public-image.webp" alt="Document example"><a href="/account/orders">Private</a><a href="/api/customer-config">API</a><a href="https://elsewhere.invalid/">External</a><a href="/#dynamic-faq">Dynamic anchor</a></main></body></html>'''
        def fetcher(url, method='GET'):
            calls.append((url, method))
            response = {'url': url, 'status': 200, 'final_url': url, 'headers': {}, 'body': ''}
            path = url.removeprefix(origin)
            if path == '/sitemap.xml': response['body'] = '<urlset><url><loc>' + origin + '/</loc></url></urlset>'
            elif path == '/robots.txt': response['body'] = robots or 'User-agent: *\nDisallow: /account\nSitemap: ' + origin + '/sitemap.xml\n'
            elif path == '/': response['body'] = source
            elif path == '/public-image.webp': response['status'] = resource_status
            elif path in health.VARIANTS:
                response['status'] = slash_status
                if slash_status == 200:
                    response['final_url'] = origin + '/' if path in ('/shop', '/shop/', '/shop.html') else url.removesuffix('/').removesuffix('.html')
            elif path == '/_pure-public-health-missing-page': response['status'] = missing_status
            else: raise AssertionError('Unexpected network target: ' + url)
            return response
        return fetcher, calls

    def test_healthy_public_source_and_assets_pass_without_private_or_external_requests(self):
        fetcher, calls = self.fixture()
        report = health.run(fetcher, workers=1)
        self.assertTrue(report['ok'], report['issues'])
        self.assertEqual(report['page_count'], 1)
        self.assertEqual(report['resource_count'], 1)
        self.assertTrue(all(url.startswith(health.ORIGIN) and '/account' not in url and '/api/' not in url for url, method in calls))
        self.assertTrue(all(method in ('GET', 'HEAD') for url, method in calls))

    def test_only_the_bare_origin_is_an_equivalent_root_and_catalog_aliases_must_land_there(self):
        origin = health.ORIGIN
        base = '<title>Home</title><meta name="description" content="Home"><h1>Home</h1>'
        for values, valid in [([origin], True), ([origin, origin + '/'], False), ([origin + '/?x=1'], False),
                              ([origin.replace('https:', 'http:')], False), ([origin + '/shop'], False)]:
            with self.subTest(values=values):
                fetcher, _ = self.fixture(page=base + ''.join('<link rel="canonical" href="' + v + '">' for v in values))
                self.assertEqual(health.run(fetcher, workers=1)['ok'], valid)
        fetcher, _ = self.fixture()
        def stale(url, method='GET'):
            response = fetcher(url, method)
            if url == origin + '/shop/': response['final_url'] = origin + '/shop'
            return response
        issues = health.run(stale, workers=1)['issues']
        self.assertEqual([(i['url'], i['code']) for i in issues], [(origin + '/shop/', 'public_variant_redirect')])

    def test_real_failure_modes_fail_the_run(self):
        source = '<title>Documentation</title><meta name="description" content="Description"><meta name="robots" content="noindex"><link rel="canonical" href="https://getpurelabs.com/wrong"><h1>Documentation</h1><script type="application/ld+json">{bad}</script><img src="/public-image.webp">'
        fetcher, calls = self.fixture(page=source, resource_status=404, slash_status=404, missing_status=200)
        report = health.run(fetcher, workers=1)
        self.assertFalse(report['ok'])
        codes = {issue['code'] for issue in report['issues']}
        self.assertTrue({'canonical_mismatch','noindex_in_sitemap','invalid_schema_json','missing_image_alt','public_resource_unavailable','public_variant_redirect','missing_page_status'} <= codes)

    def test_only_document_head_titles_count(self):
        diagram = '<svg role="img" aria-labelledby="trace-title"><title id="trace-title">Chromatogram</title></svg>'
        for head, titles, valid in [
            ('<title>Peptide report</title>', ['Peptide report'], True),
            ('', [], False),
            ('<title> </title>', [''], False),
            ('<title>Peptide report</title><title>Duplicate</title>', ['Peptide report', 'Duplicate'], False),
        ]:
            with self.subTest(head=head):
                source = ('<html><head><template><title>Template</title></template>' + head +
                          '<meta name="description" content="Documentation">' +
                          '<link rel="canonical" href="' + health.ORIGIN + '/"></head>' +
                          '<body><h1>Report</h1>' + diagram + '</body></html>')
                fetcher, _ = self.fixture(page=source)
                report = health.run(fetcher, workers=1)
                self.assertEqual(report['pages'][0]['title'], titles)
                self.assertEqual('title_count' not in {issue['code'] for issue in report['issues']}, valid)

    def test_implied_head_ends_before_body_elements_or_text(self):
        self.assertEqual(health.Page('<title>Report</title><main><title>Body</title></main>').titles, ['Report'])
        self.assertEqual(health.Page('Body text<title>Body</title>').titles, [])

    def test_robots_sitewide_block_is_detected(self):
        fetcher, calls = self.fixture(robots='User-agent: *\nDisallow: /\nSitemap: ' + health.ORIGIN + '/sitemap.xml\n')
        report = health.run(fetcher, workers=1)
        self.assertIn('blocked_by_robots', {issue['code'] for issue in report['issues']})

    def test_invalid_sitemap_stops_before_other_requests(self):
        calls=[]
        def fetcher(url, method='GET'):
            calls.append(url)
            return {'url':url,'status':200,'body':'<broken'}
        report=health.run(fetcher, workers=1)
        self.assertEqual(report['issues'][0]['code'],'sitemap_invalid')
        self.assertEqual(calls,[health.ORIGIN+'/sitemap.xml'])

    def test_time_limit_stops_new_network_requests_and_returns_a_report(self):
        fetcher, calls = self.fixture()
        with patch.object(health.time, 'monotonic', side_effect=[0, health.MAX_SECONDS]):
            report = health.run(fetcher, workers=1)
        self.assertFalse(report['ok'])
        self.assertEqual(calls, [])
        self.assertIn('time limit', report['issues'][0]['detail'])

    def test_external_redirects_and_private_targets_are_rejected(self):
        for value in ['/account/orders?token=secret','/account.html','/my-account.html','/admin.html','/api/checkout','/track-order','/checkout','/cart','https://external.invalid/image.png','javascript:alert(1)']:
            self.assertIsNone(health.public_target(health.ORIGIN,value))
        self.assertEqual(health.public_target(health.ORIGIN,'/shop?utm_campaign=private#x'),health.ORIGIN+'/shop')
        request = health.urllib.request.Request(health.ORIGIN + '/shop/', method='HEAD')
        handler = health.PublicRedirects()
        for target in ['https://external.invalid/', health.ORIGIN + '/account.html', health.ORIGIN + '/api/checkout']:
            with self.assertRaises(ValueError):
                handler.redirect_request(request, None, 301, 'Moved', {}, target)
        redirected = handler.redirect_request(request, None, 301, 'Moved', {}, health.ORIGIN + '/shop')
        self.assertEqual(redirected.full_url, health.ORIGIN + '/shop')
        self.assertEqual(redirected.get_method(), 'HEAD')


if __name__ == '__main__':
    unittest.main()
