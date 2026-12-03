const crypto = require('crypto');
const { MongoClient } = require('mongodb');

try {
  require('dotenv').config();
} catch (_) {
  // dotenv is optional in production serverless environments
}

const DEFAULT_DB_NAME = 'mpi_sheet';
const DEFAULT_COLLECTION_NAME = 'records';

let inMemoryRecords = {};

/**
 * Returns a cached MongoDB collection handle for warm serverless invocations.
 */
async function getRecordsCollection() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    return null;
  }

  if (!globalThis.__mpiMongoClientPromise) {
    const client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 8000,
      maxPoolSize: 10
    });
    globalThis.__mpiMongoClientPromise = client.connect().catch((err) => {
      globalThis.__mpiMongoClientPromise = null;
      throw err;
    });
  }

  const client = await globalThis.__mpiMongoClientPromise;
  const dbName = process.env.MONGODB_DB || DEFAULT_DB_NAME;
  const collectionName = process.env.MONGODB_COLLECTION || DEFAULT_COLLECTION_NAME;
  const collection = client.db(dbName).collection(collectionName);

  if (!globalThis.__mpiMongoIndexPromise) {
    globalThis.__mpiMongoIndexPromise = collection
      .createIndex({ employeeName: 1, monthYear: 1 }, { unique: true })
      .catch((err) => {
        globalThis.__mpiMongoIndexPromise = null;
        console.warn('[MongoDB] Index creation warning:', err.message);
      });
  }
  await globalThis.__mpiMongoIndexPromise;

  return collection;
}

/**
 * Loads all MPI records grouped as { [employeeName]: { [monthYear]: SheetRecord } }.
 */
async function loadRecords() {
  const collection = await getRecordsCollection();
  if (!collection) {
    return inMemoryRecords;
  }

  const docs = await collection.find({}, { projection: { _id: 0 } }).toArray();
  const grouped = {};
  for (const doc of docs) {
    if (!doc.employeeName || !doc.monthYear) continue;
    if (!grouped[doc.employeeName]) {
      grouped[doc.employeeName] = {};
    }
    grouped[doc.employeeName][doc.monthYear] = doc;
  }
  return grouped;
}

/**
 * Upserts a single employee/monthYear record, preserving existing fields when omitted.
 */
async function saveRecord(payload) {
  const employeeName = (payload.employeeName || '').trim();
  const monthYear = (payload.monthYear || '').trim().toUpperCase();

  const collection = await getRecordsCollection();
  if (!collection) {
    if (!inMemoryRecords[employeeName]) {
      inMemoryRecords[employeeName] = {};
    }
    const existing = inMemoryRecords[employeeName][monthYear] || {};
    const updatedRecord = buildUpdatedRecord(employeeName, monthYear, payload, existing);
    inMemoryRecords[employeeName][monthYear] = updatedRecord;
    return updatedRecord;
  }

  const existing = (await collection.findOne({ employeeName, monthYear }, { projection: { _id: 0 } })) || {};
  const updatedRecord = buildUpdatedRecord(employeeName, monthYear, payload, existing);

  await collection.updateOne(
    { employeeName, monthYear },
    { $set: updatedRecord },
    { upsert: true }
  );

  return updatedRecord;
}

function buildUpdatedRecord(employeeName, monthYear, payload, existing) {
  return {
    employeeName,
    monthYear,
    points: payload.points !== undefined ? payload.points : (existing.points || ''),
    extraCurricularActivity: payload.extraCurricularActivity !== undefined
      ? payload.extraCurricularActivity
      : (payload.extraordinary !== undefined ? payload.extraordinary : (existing.extraCurricularActivity || '')),
    teamLeadReview: payload.teamLeadReview !== undefined ? payload.teamLeadReview : (existing.teamLeadReview || ''),
    teamLeadRating: payload.teamLeadRating !== undefined ? payload.teamLeadRating : (existing.teamLeadRating ?? null),
    hrReview: payload.hrReview !== undefined ? payload.hrReview : (existing.hrReview || ''),
    hrRating: payload.hrRating !== undefined ? payload.hrRating : (existing.hrRating ?? null),
    status: payload.status !== undefined ? payload.status : (existing.status || 'Pending'),
    updatedAt: payload.updatedAt || new Date().toISOString()
  };
}

// RFC 6238 TOTP Engine for Team Lead / HR Verification
function base32tohex(base32) {
  const base32chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  let hex = '';
  for (let i = 0; i < base32.length; i++) {
    const val = base32chars.indexOf(base32.charAt(i).toUpperCase());
    if (val >= 0) bits += val.toString(2).padStart(5, '0');
  }
  for (let i = 0; i + 4 <= bits.length; i += 4) {
    hex += parseInt(bits.substr(i, 4), 2).toString(16);
  }
  return hex;
}

function generateTOTP(secretBase32, offset = 0) {
  const counter = Math.floor(Date.now() / 1000 / 30) + offset;
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigInt64BE(BigInt(counter));
  const key = Buffer.from(base32tohex(secretBase32), 'hex');
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const off = hmac[hmac.length - 1] & 0xf;
  const code = ((hmac[off] & 0x7f) << 24) | ((hmac[off + 1] & 0xff) << 16) | ((hmac[off + 2] & 0xff) << 8) | (hmac[off + 3] & 0xff);
  return (code % 1000000).toString().padStart(6, '0');
}

function verifyTOTP(token, secretBase32) {
  const clean = (token || '').replace(/\D/g, '');
  if (clean.length !== 6) return false;
  for (const offset of [-1, 0, 1]) {
    if (generateTOTP(secretBase32, offset) === clean) return true;
  }
  return false;
}

module.exports = {
  getRecordsCollection,
  loadRecords,
  saveRecord,
  verifyTOTP
};
