#!/usr/bin/env python3
"""Read-only production crawl. Uses the Python standard library and no credentials."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit, urlunsplit
from urllib.robotparser import RobotFileParser
import argparse
import json
import re
import sys
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET

ORIGIN = 'https://getpurelabs.com'
MAX_PAGES = 500
MAX_RESOURCES = 500
MAX_BODY = 2 * 1024 * 1024
MAX_SECONDS = 8 * 60
PRIVATE = re.compile(r'^/(?:admin(?:[-/.]|$)|api(?:[/.]|$)|account(?:[/.]|$)|my-account(?:[/.]|$)|track-order(?:[/.]|$)|checkout(?:[-/.]|$)|pay(?:[-/.]|$)|invoice(?:[-/.]|$)|cart(?:[/.]|$)|bulk-orders/checkout|subscribe-and-save/checkout)')
# The catalogue moved to the homepage. Keep this in sync with catalog-url.cjs.
CATALOG_ALIASES = ('/shop', '/shop/', '/shop.html')
VARIANTS = [*CATALOG_ALIASES, '/local/', '/about/', '/coas/', '/product/bpc-157/', '/collections/peptide-blends/', '/collections/peptide-blends.html']


class PublicRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        target = urlsplit(newurl)
        if target.scheme != 'https' or target.netloc != 'getpurelabs.com' or PRIVATE.match(target.path):
            raise ValueError('Redirect left the permitted public website')
        redirected = super().redirect_request(req, fp, code, msg, headers, newurl)
        if redirected is not None and req.get_method() == 'HEAD': redirected.method = 'HEAD'
        return redirected


def fetch(url, method='GET'):
    """Fetch public URLs only. Never carry cookies, authentication or form data."""
    if method not in ('GET', 'HEAD'):
        return {'url': url, 'error': 'Only read-only GET and HEAD requests are permitted'}
    parts = urlsplit(url)
    if parts.scheme != 'https' or parts.netloc != 'getpurelabs.com' or PRIVATE.match(parts.path):
        return {'url': url, 'error': 'URL is outside the permitted public website'}
    try:
        request = urllib.request.Request(url, method=method, headers={'User-Agent': 'PURE-Public-Health/1.0'})
        opener = urllib.request.build_opener(PublicRedirects())
        try:
            response = opener.open(request, timeout=20)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            body = response.read(MAX_BODY + 1) if method == 'GET' else b''
            if len(body) > MAX_BODY:
                return {'url': url, 'error': 'Response exceeds the public audit size limit'}
            return {'url': url, 'status': response.status, 'final_url': response.geturl(),
                    'headers': {k.lower(): v for k, v in response.headers.items()},
                    'body': body.decode('utf-8', errors='replace')}
    except (OSError, ValueError, urllib.error.URLError) as error:
        return {'url': url, 'error': str(error)}


class Page(HTMLParser):
    def __init__(self, source):
        super().__init__(convert_charrefs=True)
        self.titles, self.h1, self.descriptions, self.canonicals, self.robots = [], [], [], [], []
        self.links, self.images, self.assets, self.schema_errors = [], [], [], []
        self._title = self._h1 = self._schema = None
        # HTML permits omitted head tags. A body element or body text ends the
        # implicit head, and a title inside template content is not document metadata.
        self._in_head = True
        self._head_containers = []
        self.feed(source)
        self.close()

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if self._in_head:
            if tag in ('title', 'script', 'style', 'template', 'noscript', 'noframes'):
                if tag == 'title' and not self._head_containers:
                    self._title = []
                self._head_containers.append(tag)
            elif not self._head_containers and tag not in ('html', 'head', 'base', 'basefont', 'bgsound', 'link', 'meta'):
                self._in_head = False
        if tag == 'h1': self._h1 = []
        elif tag == 'meta':
            name = values.get('name', '').lower()
            if name == 'description': self.descriptions.append(values.get('content', ''))
            elif name in ('robots', 'googlebot'): self.robots.append(values.get('content', ''))
        elif tag == 'link':
            relation = values.get('rel', '').lower().split()
            if 'canonical' in relation: self.canonicals.append(values.get('href', ''))
            elif 'stylesheet' in relation: self.assets.append(values.get('href', ''))
        elif tag == 'a' and values.get('href'): self.links.append(values['href'])
        elif tag == 'img':
            self.images.append({'src': values.get('src', ''), 'alt': values.get('alt')})
            if values.get('src'): self.assets.append(values['src'])
        elif tag == 'script':
            if values.get('src'): self.assets.append(values['src'])
            if values.get('type', '').lower() == 'application/ld+json': self._schema = []

    def handle_data(self, data):
        if self._in_head and not self._head_containers and data.strip():
            self._in_head = False
        if self._title is not None: self._title.append(data)
        if self._h1 is not None: self._h1.append(data)
        if self._schema is not None: self._schema.append(data)

    def handle_endtag(self, tag):
        if self._in_head:
            if self._head_containers and tag == self._head_containers[-1]:
                self._head_containers.pop()
            elif not self._head_containers and tag in ('head', 'body', 'html'):
                self._in_head = False
        if tag == 'title' and self._title is not None:
            self.titles.append(' '.join(''.join(self._title).split())); self._title = None
        elif tag == 'h1' and self._h1 is not None:
            self.h1.append(' '.join(''.join(self._h1).split())); self._h1 = None
        elif tag == 'script' and self._schema is not None:
            try: json.loads(''.join(self._schema))
            except (ValueError, TypeError): self.schema_errors.append('Invalid JSON-LD')
            self._schema = None


def public_target(base, value):
    try:
        target = urlsplit(urljoin(base, value))
        if target.scheme != 'https' or target.netloc != 'getpurelabs.com' or PRIVATE.match(target.path): return None
        # Audit each public destination once without tracking parameters or fragments.
        return urlunsplit((target.scheme, target.netloc, target.path or '/', '', ''))
    except ValueError:
        return None


def run(fetcher=fetch, workers=4):
    issues, warnings, pages, resources = [], [], [], set()
    started = time.monotonic()
    def problem(url, code, detail): issues.append({'url': url, 'code': code, 'detail': detail})
    def get(url, method='GET'):
        if time.monotonic() - started >= MAX_SECONDS:
            return {'url': url, 'error': 'The bounded public audit time limit was reached'}
        result = fetcher(url, method)
        # Retry only a transient failure; no mutation is ever sent.
        if (result.get('error') or result.get('status') in (429, 500, 502, 503, 504)) and time.monotonic() - started < MAX_SECONDS:
            result = fetcher(url, method)
        return result

    sitemap_url = ORIGIN + '/sitemap.xml'
    sitemap = get(sitemap_url)
    if sitemap.get('status') != 200:
        problem(sitemap_url, 'sitemap_unavailable', sitemap.get('error') or str(sitemap.get('status')))
        return result(issues, warnings, pages, 0, 0)
    try:
        tree = ET.fromstring(sitemap.get('body', ''))
        urls = [node.text.strip() for node in tree.iter() if node.tag.rsplit('}', 1)[-1] == 'loc' and node.text]
    except ET.ParseError:
        problem(sitemap_url, 'sitemap_invalid', 'The sitemap is not valid XML')
        return result(issues, warnings, pages, 0, 0)
    if not urls or len(urls) > MAX_PAGES:
        problem(sitemap_url, 'sitemap_size', 'Expected between 1 and %s URLs' % MAX_PAGES)
        return result(issues, warnings, pages, len(urls), 0)
    if len(urls) != len(set(urls)): problem(sitemap_url, 'duplicate_sitemap_url', 'A URL appears more than once')
    safe_urls = []
    for url in urls:
        if public_target(ORIGIN, url) != url:
            code = 'private_sitemap_url' if PRIVATE.match(urlsplit(url).path) else 'noncanonical_sitemap_url'
            problem(sitemap_url, code, url)
        else: safe_urls.append(url)

    robots_url = ORIGIN + '/robots.txt'
    robots_response = get(robots_url)
    robots = RobotFileParser()
    if robots_response.get('status') == 200:
        robots.parse(robots_response.get('body', '').splitlines())
        if sitemap_url not in (robots.site_maps() or []): problem(robots_url, 'missing_sitemap_reference', sitemap_url)
    else:
        problem(robots_url, 'robots_unavailable', robots_response.get('error') or str(robots_response.get('status')))
        robots.parse([])

    with ThreadPoolExecutor(max_workers=workers) as pool:
        responses = list(pool.map(get, safe_urls))
    metadata = {'title': {}, 'description': {}}
    for response in responses:
        url = response['url']
        if response.get('status') != 200:
            problem(url, 'page_unavailable', response.get('error') or str(response.get('status'))); continue
        if response.get('final_url') != url: problem(url, 'sitemap_redirect', response.get('final_url'))
        if not robots.can_fetch('Googlebot', url): problem(url, 'blocked_by_robots', 'Sitemap page is disallowed for Googlebot')
        doc = Page(response.get('body', ''))
        row = {'url': url, 'status': response['status'], 'title': doc.titles, 'h1': doc.h1, 'canonical': doc.canonicals}
        pages.append(row)
        for name, values in [('title', doc.titles), ('description', doc.descriptions), ('h1', doc.h1)]:
            if len(values) != 1 or not values[0].strip(): problem(url, name + '_count', 'Expected exactly one nonempty ' + name)
            elif name in metadata: metadata[name].setdefault(values[0], []).append(url)
        # An empty HTTPS path and "/" identify the same homepage. Keep exact
        # path, scheme, host and cardinality checks for all other canonicals.
        root_match = url == ORIGIN + '/' and doc.canonicals == [ORIGIN]
        if doc.canonicals != [url] and not root_match: problem(url, 'canonical_mismatch', str(doc.canonicals))
        directives = doc.robots + [response.get('headers', {}).get('x-robots-tag', '')]
        if any(re.search(r'\bnoindex\b|\bnone\b', text, re.I) for text in directives): problem(url, 'noindex_in_sitemap', 'A sitemap page forbids indexing')
        for error in doc.schema_errors: problem(url, 'invalid_schema_json', error)
        for image in doc.images:
            if image['alt'] is None: problem(url, 'missing_image_alt', image['src'])
        for value in doc.links + doc.assets:
            target = public_target(url, value)
            if target and target not in safe_urls: resources.add(target)
    for name, values in metadata.items():
        for value, duplicate_urls in values.items():
            if len(duplicate_urls) > 1: warnings.append({'code': 'duplicate_' + name, 'value': value, 'urls': duplicate_urls})
    if len(resources) > MAX_RESOURCES:
        problem(ORIGIN, 'resource_limit', 'Public destinations exceeded the bounded audit limit')
        resources = set(sorted(resources)[:MAX_RESOURCES])
    def check_resource(url):
        response = get(url, 'HEAD')
        if response.get('status') in (405, 501): response = get(url)
        return response
    with ThreadPoolExecutor(max_workers=workers) as pool:
        checks = list(pool.map(check_resource, sorted(resources)))
    for response in checks:
        if response.get('status') != 200: problem(response['url'], 'public_resource_unavailable', response.get('error') or str(response.get('status')))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        variants = list(pool.map(check_resource, [ORIGIN + path for path in VARIANTS]))
    for response in variants:
        path = response['url'].removeprefix(ORIGIN)
        expected = ORIGIN + ('/' if path in CATALOG_ALIASES else path.removesuffix('/').removesuffix('.html'))
        if response.get('status') != 200 or response.get('final_url') != expected:
            problem(response['url'], 'public_variant_redirect', 'Expected redirect to ' + expected)
    missing_url = ORIGIN + '/_pure-public-health-missing-page'
    missing = get(missing_url, 'HEAD')
    if missing.get('status') not in (404, 410): problem(missing_url, 'missing_page_status', 'Unknown paths must return 404 or 410')
    return result(issues, warnings, pages, len(urls), len(resources))


def result(issues, warnings, pages, sitemap_count, resource_count):
    return {'checked_at_utc': datetime.now(timezone.utc).isoformat(), 'origin': ORIGIN,
            'scope': 'Public HTTP/source checks only; no credentials, forms, checkout or private routes. Not a ranking or rendered-browser test.',
            'ok': not issues, 'sitemap_url_count': sitemap_count, 'page_count': len(pages),
            'resource_count': resource_count, 'issues': issues, 'warnings': warnings, 'pages': pages}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', default='build/public-site-health.json')
    args = parser.parse_args()
    report = run()
    output = Path(args.output); output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps({k: v for k, v in report.items() if k != 'pages'}, indent=2))
    if not report['ok']: return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
