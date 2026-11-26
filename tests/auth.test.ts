import test from 'node:test';
import assert from 'node:assert/strict';
import {consentPolicy,oauthHandoff} from '../server/auth';

test('consent permits the validated OAuth callback origin without exposing query parameters',()=>{
  const policy=consentPolicy('https://chatgpt.com/connector/callback?state=private');
  assert.match(policy,/form-action 'self' https:\/\/chatgpt\.com$/);
  assert.match(policy,/frame-ancestors 'none'/);
  assert.ok(!policy.includes('private'));
  assert.ok(!policy.includes('*'));
});

test('consent rejects callback origins that cannot be safely represented in CSP',()=>{
  assert.throws(()=>consentPolicy('javascript:alert(1)'));
  assert.throws(()=>consentPolicy('https://example.test;unsafe'));
  assert.match(consentPolicy('http://127.0.0.1:5000/callback'),/http:\/\/127\.0\.0\.1:5000$/);
});


test('OAuth handoff safely carries the callback, isolates scripts and prevents code leakage',async()=>{
  const target='https://client.example/callback?code=one-time&state='+encodeURIComponent('</script><script>alert(1)</script>');
  const response=oauthHandoff(target),html=await response.text(),policy=response.headers.get('Content-Security-Policy');
  assert.equal(response.status,200);assert.equal(response.headers.get('Cache-Control'),'no-store');assert.equal(response.headers.get('Referrer-Policy'),'no-referrer');
  assert.ok(policy);const nonceMatch=html.match(/<script nonce="([^"]+)">/);assert.ok(nonceMatch);const nonce=nonceMatch[1];assert.ok(policy.includes(`script-src 'nonce-${nonce}'`));
  assert.ok(policy.includes("default-src 'none'"));assert.ok(policy.includes("form-action 'none'"));assert.ok(policy.includes("frame-ancestors 'none'"));assert.ok(policy.includes("base-uri 'none'"));
  assert.ok(!policy.includes('one-time'));assert.ok(!policy.includes('*'));assert.ok(!html.includes('<script>alert(1)'));
  assert.match(html,/id="continueOAuth"/);assert.match(html,/&amp;state=/);
  const navigation=html.match(/window\.location\.replace\((.+)\);<\/script>/);assert.ok(navigation);assert.equal(JSON.parse(navigation[1]),new URL(target).href);
  assert.throws(()=>oauthHandoff('javascript:alert(1)'));assert.throws(()=>oauthHandoff('data:text/html,test'));
});
