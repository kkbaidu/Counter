// A stand-in for Paystack, for the tests and `pnpm demo --pretend-momo`. No money is involved.
// The last digit of the number decides what happens: 2 asks for a code (1234), 3 is declined,
// 4 is never approved, anything else is approved after a few seconds.
import { createServer } from 'node:http';

export function startFakePaystack({ port = 56062, approveAfter = 2 } = {}) {
  const charges = new Map();
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const part of req) text += part;
    const body = text ? JSON.parse(text) : {};
    const reply = (data, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ status: status < 400, message: 'stand-in', data })); };
    if (!/^Bearer sk_test_/.test(req.headers.authorization ?? '') || req.headers.authorization.includes('refused')) return reply(null, 401);
    const path = new URL(req.url, 'http://x').pathname;
    const answer = (c, status, display_text) => reply({ status, reference: c.reference, amount: c.amount, currency: 'GHS', display_text });
    if (path === '/charge') {
      const c = { reference: body.reference, amount: body.amount, ends: body.mobile_money.phone.at(-1), asked: 0, done: false };
      charges.set(c.reference, c);
      if (c.ends === '2') return answer(c, 'send_otp', 'Ask for the code sent to the customer.');
      return answer(c, 'pay_offline', 'Approve the request on your phone.');
    }
    if (path === '/charge/submit_otp') {
      const c = charges.get(body.reference);
      if (!c || body.otp !== '1234') return reply({ message: 'That code is wrong.' }, 400);
      c.done = true;
      return answer(c, 'success');
    }
    if (path.startsWith('/transaction/verify/')) {
      const c = charges.get(path.split('/').pop());
      if (!c) return reply(null, 404);
      if (c.done) return answer(c, 'success');
      if (c.ends === '3') return answer(c, 'failed');
      if (c.ends !== '4' && c.ends !== '2' && ++c.asked >= approveAfter) { c.done = true; return answer(c, 'success'); }
      return answer(c, 'pending');
    }
    if (path === '/transaction') return reply([]);
    reply(null, 404);
  });
  return new Promise((ok, no) => { server.on('error', no); server.listen(port, '127.0.0.1', () => ok({
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise(done => { server.closeAllConnections(); server.close(done); }),
  })); });
}
