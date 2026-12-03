// Vercel Serverless Function for MPI Sheet Records (api/records.js)
const { loadRecords, saveRecord, verifyTOTP } = require('../lib/records-store');

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Content-Type': 'application/json; charset=utf-8'
};

async function processRequest(method, rawBody) {
  if (method === 'OPTIONS') {
    return { statusCode: 204, body: null };
  }

  if (method === 'GET') {
    try {
      const records = await loadRecords();
      return { statusCode: 200, body: { success: true, data: records } };
    } catch (err) {
      console.error('[Records API] MongoDB read error:', err);
      return { statusCode: 500, body: { success: false, error: 'Database read failed: ' + err.message } };
    }
  }

  if (method === 'POST') {
    let payload;
    try {
      payload = typeof rawBody === 'string' ? JSON.parse(rawBody || '{}') : (rawBody || {});
    } catch (err) {
      return { statusCode: 400, body: { success: false, error: 'Invalid JSON: ' + err.message } };
    }

    if (payload.action === 'verify_totp') {
      const code = (payload.code || '').replace(/\D/g, '');
      const role = (payload.role || 'tl').toLowerCase();
      const secret = role === 'hr'
        ? (process.env.HR_TOTP_SECRET || 'MPIHR22367REVKEY')
        : (process.env.TOTP_SECRET || 'MPSR2236TLREVKEY');

      const isValid = verifyTOTP(code, secret);
      if (isValid) {
        return {
          statusCode: 200,
          body: {
            success: true,
            verified: true,
            role,
            message: `${role === 'hr' ? 'HR' : 'Team Lead'} TOTP Verification successful.`
          }
        };
      }
      return {
        statusCode: 401,
        body: {
          success: false,
          verified: false,
          error: `Invalid 6-digit ${role === 'hr' ? 'HR' : 'Team Lead'} code. Please verify against your Authenticator app.`
        }
      };
    }

    const employeeName = (payload.employeeName || '').trim();
    const monthYear = (payload.monthYear || '').trim().toUpperCase();
    if (!employeeName || !monthYear) {
      return { statusCode: 400, body: { success: false, error: 'employeeName and monthYear are required.' } };
    }

    try {
      const updatedRecord = await saveRecord(payload);
      return {
        statusCode: 200,
        body: {
          success: true,
          message: `Record for ${employeeName} (${monthYear}) saved successfully.`,
          data: updatedRecord
        }
      };
    } catch (err) {
      console.error('[Records API] MongoDB write error:', err);
      return { statusCode: 500, body: { success: false, error: 'Database write failed: ' + err.message } };
    }
  }

  return { statusCode: 405, body: { success: false, error: 'Method Not Allowed' } };
}

module.exports = async function handler(req, res) {
  // Support AWS Lambda / Netlify signature (event, context)
  if (!res || typeof res.setHeader !== 'function') {
    const result = await processRequest(req.httpMethod, req.body);
    return {
      statusCode: result.statusCode,
      headers: CORS_HEADERS,
      body: result.body === null ? '' : JSON.stringify(result.body)
    };
  }

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  const result = await processRequest(req.method, req.body);
  if (result.body === null) {
    return res.status(result.statusCode).end();
  }
  return res.status(result.statusCode).json(result.body);
};
