// Netlify Serverless Function for MPI Sheet Records
const { loadRecords, saveRecord, verifyTOTP } = require('../../lib/records-store');

const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Content-Type': 'application/json; charset=utf-8'
};

exports.handler = async function (event) {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: HEADERS, body: '' };
  }

  if (event.httpMethod === 'GET') {
    try {
      const records = await loadRecords();
      return {
        statusCode: 200,
        headers: HEADERS,
        body: JSON.stringify({ success: true, data: records })
      };
    } catch (err) {
      console.error('[Netlify Function] MongoDB read error:', err);
      return {
        statusCode: 500,
        headers: HEADERS,
        body: JSON.stringify({ success: false, error: 'Database read failed: ' + err.message })
      };
    }
  }

  if (event.httpMethod === 'POST') {
    let payload;
    try {
      payload = JSON.parse(event.body || '{}');
    } catch (err) {
      return {
        statusCode: 400,
        headers: HEADERS,
        body: JSON.stringify({ success: false, error: 'Invalid JSON: ' + err.message })
      };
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
          headers: HEADERS,
          body: JSON.stringify({
            success: true,
            verified: true,
            role,
            message: `${role === 'hr' ? 'HR' : 'Team Lead'} TOTP Verification successful.`
          })
        };
      }
      return {
        statusCode: 401,
        headers: HEADERS,
        body: JSON.stringify({
          success: false,
          verified: false,
          error: `Invalid 6-digit ${role === 'hr' ? 'HR' : 'Team Lead'} code. Please verify against your Authenticator app.`
        })
      };
    }

    const employeeName = (payload.employeeName || '').trim();
    const monthYear = (payload.monthYear || '').trim().toUpperCase();
    if (!employeeName || !monthYear) {
      return {
        statusCode: 400,
        headers: HEADERS,
        body: JSON.stringify({ success: false, error: 'employeeName and monthYear are required.' })
      };
    }

    try {
      const updatedRecord = await saveRecord(payload);
      return {
        statusCode: 200,
        headers: HEADERS,
        body: JSON.stringify({
          success: true,
          message: `Record for ${employeeName} (${monthYear}) saved successfully.`,
          data: updatedRecord
        })
      };
    } catch (err) {
      console.error('[Netlify Function] MongoDB write error:', err);
      return {
        statusCode: 500,
        headers: HEADERS,
        body: JSON.stringify({ success: false, error: 'Database write failed: ' + err.message })
      };
    }
  }

  return {
    statusCode: 405,
    headers: HEADERS,
    body: JSON.stringify({ success: false, error: 'Method Not Allowed' })
  };
};
