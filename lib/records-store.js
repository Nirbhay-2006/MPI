const crypto = require('crypto');
const { MongoClient } = require('mongodb');

try {
  require('dotenv').config();
} catch (_) {
  // dotenv is optional in production serverless environments
}

const DEFAULT_DB_NAME = 'mpi_sheet';
const DEFAULT_COLLECTION_NAME = 'records';
const DEFAULT_USERS_COLLECTION = 'users';

const ROLES = {
  HR: 'HR',
  SENIOR_TEAM_LEAD: 'SENIOR_TEAM_LEAD',
  REGULAR_SENIOR: 'REGULAR_SENIOR'
};

class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

function getTokenSecret() {
  return process.env.AUTH_TOKEN_SECRET || process.env.MONGODB_URI || 'mpi-sheet-auth-secret-2026';
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  const actualBuf = crypto.scryptSync(String(password), salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function base64UrlEncode(input) {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input) {
  return Buffer.from(input, 'base64url').toString('utf8');
}

function signAuthToken(user) {
  const payload = {
    userId: user.userId,
    seniorId: user.seniorId || null,
    role: user.role,
    name: user.name,
    email: user.email,
    exp: Date.now() + 24 * 60 * 60 * 1000
  };
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signature = crypto
    .createHmac('sha256', getTokenSecret())
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

function decodeAndVerifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) {
    throw new HttpError(401, 'Authentication required.');
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    throw new HttpError(401, 'Invalid authentication token.');
  }
  const [encodedPayload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getTokenSecret())
    .update(encodedPayload)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    throw new HttpError(401, 'Invalid authentication signature.');
  }

  let payload;
  try {
    payload = JSON.parse(base64UrlDecode(encodedPayload));
  } catch {
    throw new HttpError(401, 'Malformed authentication token.');
  }

  if (!payload || !payload.userId || !payload.exp || payload.exp < Date.now()) {
    throw new HttpError(401, 'Session expired. Please log in again.');
  }
  return payload;
}

function extractBearerToken(headers) {
  if (!headers || typeof headers !== 'object') return null;
  const authHeader = headers.authorization || headers.Authorization || '';
  if (typeof authHeader !== 'string') return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

function sanitizeUser(doc) {
  return {
    userId: doc.userId,
    seniorId: doc.seniorId || null,
    name: doc.name,
    email: doc.email,
    role: doc.role,
    isActive: doc.isActive !== false
  };
}

async function getDb() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new HttpError(500, 'MONGODB_URI is not configured on the server.');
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
  return client.db(dbName);
}

async function getRecordsCollection() {
  const db = await getDb();
  const collectionName = process.env.MONGODB_COLLECTION || DEFAULT_COLLECTION_NAME;
  const collection = db.collection(collectionName);

  if (!globalThis.__mpiMongoIndexPromise) {
    globalThis.__mpiMongoIndexPromise = collection
      .createIndex({ employeeName: 1, monthYear: 1 }, { unique: true })
      .catch((err) => {
        globalThis.__mpiMongoIndexPromise = null;
        console.warn('[MongoDB] Records index warning:', err.message);
      });
  }
  await globalThis.__mpiMongoIndexPromise;

  return collection;
}

async function getUsersCollection() {
  const db = await getDb();
  const usersCol = db.collection(DEFAULT_USERS_COLLECTION);

  if (!globalThis.__mpiUsersInitPromise) {
    globalThis.__mpiUsersInitPromise = (async () => {
      await usersCol.createIndex({ email: 1 }, { unique: true });
      await usersCol.createIndex(
        { seniorId: 1 },
        { unique: true, partialFilterExpression: { seniorId: { $type: 'string' } } }
      );
      await seedDefaultGlobalAccounts(usersCol);
    })().catch((err) => {
      globalThis.__mpiUsersInitPromise = null;
      throw err;
    });
  }
  await globalThis.__mpiUsersInitPromise;

  return usersCol;
}

async function seedDefaultGlobalAccounts(usersCol) {
  const now = new Date().toISOString();

  const hrEmail = (process.env.HR_DEFAULT_EMAIL || '').trim().toLowerCase();
  const hrPassword = process.env.HR_DEFAULT_PASSWORD || '';
  if (hrEmail && hrPassword) {
    const existingHr = await usersCol.findOne({ role: ROLES.HR });
    if (!existingHr) {
      await usersCol.updateOne(
        { email: hrEmail },
        {
          $setOnInsert: {
            userId: 'HR-GLOBAL',
            seniorId: null,
            name: 'HR Administrator',
            email: hrEmail,
            role: ROLES.HR,
            passwordHash: hashPassword(hrPassword),
            isActive: true,
            createdAt: now,
            updatedAt: now
          }
        },
        { upsert: true }
      );
    }
  }

  const stlEmail = (process.env.STL_DEFAULT_EMAIL || '').trim().toLowerCase();
  const stlPassword = process.env.STL_DEFAULT_PASSWORD || '';
  if (stlEmail && stlPassword) {
    const existingStl = await usersCol.findOne({ role: ROLES.SENIOR_TEAM_LEAD });
    if (!existingStl) {
      await usersCol.updateOne(
        { email: stlEmail },
        {
          $setOnInsert: {
            userId: 'STL-GLOBAL',
            seniorId: null,
            name: 'Senior Team Lead',
            email: stlEmail,
            role: ROLES.SENIOR_TEAM_LEAD,
            passwordHash: hashPassword(stlPassword),
            isActive: true,
            createdAt: now,
            updatedAt: now
          }
        },
        { upsert: true }
      );
    }
  }
}

async function authenticateRequest(headers) {
  const token = extractBearerToken(headers);
  const decoded = decodeAndVerifyToken(token);
  const usersCol = await getUsersCollection();
  const userDoc = await usersCol.findOne({ userId: decoded.userId });
  if (!userDoc) {
    throw new HttpError(401, 'Account not found.');
  }
  if (userDoc.isActive === false) {
    throw new HttpError(403, 'Your account has been deactivated by HR.');
  }
  return sanitizeUser(userDoc);
}

async function loginWithCredentials(emailOrUsername, password) {
  const normalized = (emailOrUsername || '').trim().toLowerCase();
  if (!normalized || !password) {
    throw new HttpError(400, 'Username/Email and password are required.');
  }

  const usersCol = await getUsersCollection();
  const userDoc = await usersCol.findOne({ email: normalized });
  if (!userDoc || !verifyPassword(password, userDoc.passwordHash)) {
    throw new HttpError(401, 'Invalid username/email or password.');
  }
  if (userDoc.isActive === false) {
    throw new HttpError(403, 'Your account is deactivated. Please contact HR.');
  }

  const user = sanitizeUser(userDoc);
  const token = signAuthToken(user);
  return { token, user };
}

async function listActiveSeniorsPublic() {
  const usersCol = await getUsersCollection();
  const docs = await usersCol
    .find(
      {
        role: { $in: [ROLES.REGULAR_SENIOR, ROLES.SENIOR_TEAM_LEAD] },
        isActive: true,
        seniorId: { $type: 'string' }
      },
      { projection: { _id: 0, seniorId: 1, name: 1, isActive: 1 } }
    )
    .sort({ name: 1 })
    .toArray();
  return docs;
}

async function listSeniorsForUser(actor) {
  if (actor.role !== ROLES.HR && actor.role !== ROLES.SENIOR_TEAM_LEAD) {
    throw new HttpError(403, 'Access denied. Only HR or Senior Team Lead can view senior lists.');
  }
  const usersCol = await getUsersCollection();
  const projection =
    actor.role === ROLES.HR
      ? { _id: 0, userId: 1, seniorId: 1, name: 1, email: 1, role: 1, isActive: 1, createdAt: 1, updatedAt: 1 }
      : { _id: 0, seniorId: 1, name: 1, isActive: 1 };

  return usersCol
    .find({ role: ROLES.REGULAR_SENIOR }, { projection })
    .sort({ name: 1 })
    .toArray();
}

function requireHr(actor) {
  if (!actor || actor.role !== ROLES.HR) {
    throw new HttpError(403, 'Forbidden. Only HR can manage senior accounts.');
  }
}

function isValidEmailAddress(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

async function createSeniorAccount(actor, payload) {
  requireHr(actor);
  const name = (payload.name || '').trim();
  const email = (payload.email || '').trim().toLowerCase();
  const password = String(payload.password || '');
  const confirmPassword = String(payload.confirmPassword || '');

  if (!name) throw new HttpError(400, 'Senior Name is required.');
  if (!isValidEmailAddress(email)) throw new HttpError(400, 'Please enter a valid email address (any provider or custom domain).');
  if (password.length < 6) throw new HttpError(400, 'Password must be at least 6 characters.');
  if (password !== confirmPassword) throw new HttpError(400, 'Password and Confirm Password do not match.');

  const usersCol = await getUsersCollection();
  const existing = await usersCol.findOne({ email });
  if (existing) {
    throw new HttpError(409, 'An account with this Username / Email already exists.');
  }

  const seniorId = `SNR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();
  const doc = {
    userId: seniorId,
    seniorId,
    name,
    email,
    role: ROLES.REGULAR_SENIOR,
    passwordHash: hashPassword(password),
    isActive: true,
    createdAt: now,
    updatedAt: now
  };

  await usersCol.insertOne(doc);
  return sanitizeUser(doc);
}

async function updateSeniorAccount(actor, payload) {
  requireHr(actor);
  const seniorId = (payload.seniorId || '').trim();
  const name = (payload.name || '').trim();
  const email = (payload.email || '').trim().toLowerCase();

  if (!seniorId) throw new HttpError(400, 'seniorId is required.');
  if (!name) throw new HttpError(400, 'Senior Name is required.');
  if (!isValidEmailAddress(email)) throw new HttpError(400, 'Please enter a valid email address (any provider or custom domain).');

  const usersCol = await getUsersCollection();
  const duplicate = await usersCol.findOne({ email, seniorId: { $ne: seniorId } });
  if (duplicate) {
    throw new HttpError(409, 'Another account already uses this Username / Email.');
  }

  const now = new Date().toISOString();
  const res = await usersCol.findOneAndUpdate(
    { seniorId, role: ROLES.REGULAR_SENIOR },
    { $set: { name, email, updatedAt: now } },
    { returnDocument: 'after', projection: { _id: 0, passwordHash: 0 } }
  );
  if (!res) {
    throw new HttpError(404, 'Senior account not found.');
  }

  // Keep seniorName synced on existing records assigned to this senior
  const recordsCol = await getRecordsCollection();
  await recordsCol.updateMany({ seniorId }, { $set: { seniorName: name } });

  return res;
}

async function resetSeniorPassword(actor, payload) {
  requireHr(actor);
  const seniorId = (payload.seniorId || '').trim();
  const password = String(payload.password || '');
  const confirmPassword = String(payload.confirmPassword || '');

  if (!seniorId) throw new HttpError(400, 'seniorId is required.');
  if (password.length < 6) throw new HttpError(400, 'New password must be at least 6 characters.');
  if (password !== confirmPassword) throw new HttpError(400, 'Password and Confirm Password do not match.');

  const usersCol = await getUsersCollection();
  const res = await usersCol.updateOne(
    { seniorId, role: ROLES.REGULAR_SENIOR },
    { $set: { passwordHash: hashPassword(password), updatedAt: new Date().toISOString() } }
  );
  if (res.matchedCount === 0) {
    throw new HttpError(404, 'Senior account not found.');
  }
  return { seniorId, updated: true };
}

async function toggleSeniorStatus(actor, payload) {
  requireHr(actor);
  const seniorId = (payload.seniorId || '').trim();
  if (!seniorId) throw new HttpError(400, 'seniorId is required.');
  if (typeof payload.isActive !== 'boolean') {
    throw new HttpError(400, 'isActive boolean is required.');
  }

  const usersCol = await getUsersCollection();
  const res = await usersCol.findOneAndUpdate(
    { seniorId, role: ROLES.REGULAR_SENIOR },
    { $set: { isActive: payload.isActive, updatedAt: new Date().toISOString() } },
    { returnDocument: 'after', projection: { _id: 0, passwordHash: 0 } }
  );
  if (!res) {
    throw new HttpError(404, 'Senior account not found.');
  }
  return res;
}

async function loadRecordsForUser(actor) {
  const collection = await getRecordsCollection();
  const filter = actor.role === ROLES.REGULAR_SENIOR ? { seniorId: actor.seniorId } : {};
  const docs = await collection.find(filter, { projection: { _id: 0 } }).toArray();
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

async function submitEmployeeSheet(payload) {
  const employeeName = (payload.employeeName || '').trim();
  const monthYear = (payload.monthYear || '').trim().toUpperCase();
  const seniorId = (payload.seniorId || '').trim();

  if (!employeeName || !monthYear) {
    throw new HttpError(400, 'employeeName and monthYear are required.');
  }
  if (!seniorId) {
    throw new HttpError(400, 'Please select a Senior Name.');
  }

  const usersCol = await getUsersCollection();
  const senior = await usersCol.findOne({
    seniorId,
    role: { $in: [ROLES.REGULAR_SENIOR, ROLES.SENIOR_TEAM_LEAD] },
    isActive: true
  });
  if (!senior) {
    throw new HttpError(400, 'Selected senior is invalid or inactive.');
  }

  const collection = await getRecordsCollection();
  const existing = (await collection.findOne({ employeeName, monthYear }, { projection: { _id: 0 } })) || {};

  const updatedRecord = {
    employeeName,
    monthYear,
    seniorId: senior.seniorId,
    seniorName: senior.name,
    points: payload.points !== undefined ? payload.points : (existing.points || ''),
    extraCurricularActivity: payload.extraCurricularActivity !== undefined
      ? payload.extraCurricularActivity
      : (payload.extraordinary !== undefined ? payload.extraordinary : (existing.extraCurricularActivity || '')),
    teamLeadReview: existing.teamLeadReview || '',
    teamLeadRating: existing.teamLeadRating ?? null,
    hrReview: existing.hrReview || '',
    hrRating: existing.hrRating ?? null,
    status: existing.status || 'Pending',
    updatedAt: payload.updatedAt || new Date().toISOString()
  };

  await collection.updateOne(
    { employeeName, monthYear },
    { $set: updatedRecord },
    { upsert: true }
  );
  return updatedRecord;
}

async function saveReviewForUser(actor, payload) {
  const employeeName = (payload.employeeName || '').trim();
  const monthYear = (payload.monthYear || '').trim().toUpperCase();
  if (!employeeName || !monthYear) {
    throw new HttpError(400, 'employeeName and monthYear are required.');
  }

  const collection = await getRecordsCollection();
  const existing = await collection.findOne({ employeeName, monthYear }, { projection: { _id: 0 } });
  if (!existing) {
    throw new HttpError(404, 'MPI record not found.');
  }

  if (actor.role === ROLES.REGULAR_SENIOR) {
    if (!existing.seniorId || existing.seniorId !== actor.seniorId) {
      throw new HttpError(403, 'Forbidden. You can only access and review MPI sheets assigned to your senior ID.');
    }
    if (payload.seniorId && payload.seniorId !== existing.seniorId) {
      throw new HttpError(403, 'Forbidden. You cannot reassign a sheet to another senior.');
    }
  }

  let updatedRecord;
  if (actor.role === ROLES.REGULAR_SENIOR || actor.role === ROLES.SENIOR_TEAM_LEAD) {
    const newStatus = existing.hrReview && existing.hrRating !== null ? 'Reviewed' : 'TL_Reviewed';
    updatedRecord = {
      ...existing,
      teamLeadReview: payload.teamLeadReview !== undefined ? payload.teamLeadReview : (existing.teamLeadReview || ''),
      teamLeadRating: payload.teamLeadRating !== undefined ? payload.teamLeadRating : (existing.teamLeadRating ?? null),
      status: newStatus,
      updatedAt: new Date().toISOString()
    };
  } else if (actor.role === ROLES.HR) {
    updatedRecord = {
      ...existing,
      teamLeadReview: payload.teamLeadReview !== undefined ? payload.teamLeadReview : (existing.teamLeadReview || ''),
      teamLeadRating: payload.teamLeadRating !== undefined ? payload.teamLeadRating : (existing.teamLeadRating ?? null),
      hrReview: payload.hrReview !== undefined ? payload.hrReview : (existing.hrReview || ''),
      hrRating: payload.hrRating !== undefined ? payload.hrRating : (existing.hrRating ?? null),
      status: payload.status !== undefined ? payload.status : (existing.status || 'Reviewed'),
      updatedAt: new Date().toISOString()
    };
  } else {
    throw new HttpError(403, 'Forbidden.');
  }

  await collection.updateOne(
    { employeeName, monthYear },
    { $set: updatedRecord },
    { upsert: false }
  );
  return updatedRecord;
}

async function handleApiRequest({ method, query = {}, headers = {}, rawBody }) {
  if (method === 'OPTIONS') {
    return { statusCode: 204, body: null };
  }

  try {
    if (method === 'GET') {
      const action = (query.action || '').trim();
      if (action === 'active_seniors') {
        const seniors = await listActiveSeniorsPublic();
        return { statusCode: 200, body: { success: true, data: seniors } };
      }

      const actor = await authenticateRequest(headers);
      if (action === 'seniors') {
        const seniors = await listSeniorsForUser(actor);
        return { statusCode: 200, body: { success: true, data: seniors } };
      }
      if (action === 'me') {
        return { statusCode: 200, body: { success: true, user: actor } };
      }

      const records = await loadRecordsForUser(actor);
      return { statusCode: 200, body: { success: true, data: records } };
    }

    if (method === 'POST') {
      let payload;
      try {
        payload = typeof rawBody === 'string' ? JSON.parse(rawBody || '{}') : (rawBody || {});
      } catch (err) {
        return { statusCode: 400, body: { success: false, error: 'Invalid JSON: ' + err.message } };
      }

      const action = (payload.action || '').trim();

      if (action === 'login') {
        const result = await loginWithCredentials(payload.email, payload.password);
        return { statusCode: 200, body: { success: true, ...result } };
      }

      if (action === 'submit_sheet') {
        const saved = await submitEmployeeSheet(payload);
        return {
          statusCode: 200,
          body: {
            success: true,
            message: `Record for ${saved.employeeName} (${saved.monthYear}) saved successfully.`,
            data: saved
          }
        };
      }

      // All remaining POST actions require authentication
      const actor = await authenticateRequest(headers);

      if (action === 'me') {
        return { statusCode: 200, body: { success: true, user: actor } };
      }
      if (action === 'create_senior') {
        const senior = await createSeniorAccount(actor, payload);
        return { statusCode: 200, body: { success: true, data: senior } };
      }
      if (action === 'update_senior') {
        const senior = await updateSeniorAccount(actor, payload);
        return { statusCode: 200, body: { success: true, data: senior } };
      }
      if (action === 'reset_senior_password') {
        const result = await resetSeniorPassword(actor, payload);
        return { statusCode: 200, body: { success: true, data: result } };
      }
      if (action === 'toggle_senior_status') {
        const senior = await toggleSeniorStatus(actor, payload);
        return { statusCode: 200, body: { success: true, data: senior } };
      }

      const updatedRecord = await saveReviewForUser(actor, payload);
      return {
        statusCode: 200,
        body: {
          success: true,
          message: `Record for ${updatedRecord.employeeName} (${updatedRecord.monthYear}) saved successfully.`,
          data: updatedRecord
        }
      };
    }

    return { statusCode: 405, body: { success: false, error: 'Method Not Allowed' } };
  } catch (err) {
    if (err instanceof HttpError) {
      return { statusCode: err.statusCode, body: { success: false, error: err.message } };
    }
    console.error('[Records API] Unexpected error:', err);
    return { statusCode: 500, body: { success: false, error: err.message || 'Internal Server Error' } };
  }
}

module.exports = {
  ROLES,
  HttpError,
  getDb,
  getRecordsCollection,
  getUsersCollection,
  loginWithCredentials,
  authenticateRequest,
  listActiveSeniorsPublic,
  listSeniorsForUser,
  createSeniorAccount,
  updateSeniorAccount,
  resetSeniorPassword,
  toggleSeniorStatus,
  loadRecordsForUser,
  submitEmployeeSheet,
  saveReviewForUser,
  handleApiRequest
};
