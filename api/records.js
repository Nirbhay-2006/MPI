// Vercel Serverless Function for MPI Sheet Records & Auth (api/records.js)
const { handleApiRequest } = require('../lib/records-store');

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Content-Type': 'application/json; charset=utf-8'
};

module.exports = async function handler(req, res) {
  // Support AWS Lambda / Netlify signature (event, context)
  if (!res || typeof res.setHeader !== 'function') {
    const result = await handleApiRequest({
      method: req.httpMethod,
      query: req.queryStringParameters || {},
      headers: req.headers || {},
      rawBody: req.body
    });
    return {
      statusCode: result.statusCode,
      headers: CORS_HEADERS,
      body: result.body === null ? '' : JSON.stringify(result.body)
    };
  }

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  const result = await handleApiRequest({
    method: req.method,
    query: req.query || {},
    headers: req.headers || {},
    rawBody: req.body
  });
  if (result.body === null) {
    return res.status(result.statusCode).end();
  }
  return res.status(result.statusCode).json(result.body);
};
