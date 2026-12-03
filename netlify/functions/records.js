// Netlify Serverless Function for MPI Sheet Records & Auth
const { handleApiRequest } = require('../../lib/records-store');

const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Content-Type': 'application/json; charset=utf-8'
};

exports.handler = async function (event) {
  const result = await handleApiRequest({
    method: event.httpMethod,
    query: event.queryStringParameters || {},
    headers: event.headers || {},
    rawBody: event.body
  });

  return {
    statusCode: result.statusCode,
    headers: HEADERS,
    body: result.body === null ? '' : JSON.stringify(result.body)
  };
};
