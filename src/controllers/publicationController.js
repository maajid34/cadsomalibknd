
'use strict';

// NOMADS_PUBLICATIONS_CRUD_V2

const Publication = require('../models/Publication');
const Media = require('../models/Media');

const publicationStorage = require(
  '../services/publicationStorage'
);

const categories = require(
  '../models/publicationCategories'
);

const languages = [
  'English',
  'Somali',
  'Swahili',
  'Arabic',
  'Amharic',
  'French',
  'Other'
];

const allowedFields = new Set([
  'title',
  'slug',
  'category',
  'description',
  'overview',
  'author',
  'publishedDate',
  'language',
  'coverImage',
  'featured',
  'tags'
]);

function invalid(message) {

  const error = new Error(message);
  error.code = 'INVALID_PUBLICATION';

  throw error;
}

function validId(value) {

  return (
    typeof value === 'string' &&
    /^[a-f0-9]{24}$/i.test(value)
  );
}

function slugify(value) {

  return String(value || '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 180)
    .replace(/-+$/, '');
}

function escapeRegex(value) {

  const special = new Set([
    '.', '*', '+', '?', '^',
    '$', '{', '}', '(', ')',
    '|', '[', ']', '\\'
  ]);

  return Array.from(String(value))
    .map(character =>
      special.has(character)
        ? '\\' + character
        : character
    )
    .join('');
}

function cleanPayload(body, creating = false) {

  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body)
  ) {
    invalid('Invalid publication data');
  }

  const result = {};

  const limits = {
    title: 250,
    slug: 180,
    description: 2000,
    overview: 20000,
    author: 250
  };

  for (const key of Object.keys(body)) {

    if (!allowedFields.has(key)) {
      invalid('Unsupported publication field');
    }

    const value = body[key];

    if (
      Object.prototype.hasOwnProperty.call(
        limits, key
      )
    ) {

      if (
        typeof value !== 'string' ||
        value.length > limits[key]
      ) {
        invalid('Invalid ' + key);
      }

      result[key] = value.trim();

      continue;
    }

    if (key === 'category') {

      if (!categories.includes(value)) {
        invalid('Invalid publication category');
      }

      result.category = value;
    }

    if (key === 'language') {

      if (!languages.includes(value)) {
        invalid('Invalid publication language');
      }

      result.language = value;
    }

    if (key === 'publishedDate') {

      if (
        typeof value !== 'string' ||
        !value.trim()
      ) {
        invalid('Invalid publication date');
      }

      const date = new Date(value);

      if (!Number.isFinite(date.getTime())) {
        invalid('Invalid publication date');
      }

      result.publishedDate = date;
    }

    if (key === 'featured') {

      if (typeof value !== 'boolean') {
        invalid('Invalid featured value');
      }

      result.featured = value;
    }

    if (key === 'coverImage') {

      if (
        value !== null &&
        value !== '' &&
        !validId(value)
      ) {
        invalid('Invalid cover image ID');
      }

      result.coverImage = value || null;
    }

    if (key === 'tags') {

      if (
        !Array.isArray(value) ||
        value.length > 30 ||
        value.some(item =>
          typeof item !== 'string' ||
          item.length > 100
        )
      ) {
        invalid('Invalid publication tags');
      }

      result.tags = [
        ...new Set(
          value.map(item => item.trim())
            .filter(Boolean)
        )
      ];
    }
  }

  if (
    Object.hasOwn(result, 'title') &&
    !result.title
  ) {
    invalid('Publication title is required');
  }

  if (
    Object.hasOwn(result, 'description') &&
    !result.description
  ) {
    invalid('Publication description is required');
  }

  if (creating && !result.slug) {
    result.slug = slugify(result.title);
  }

  if (Object.hasOwn(result, 'slug')) {

    if (
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/
        .test(result.slug)
    ) {
      invalid('Invalid publication slug');
    }
  }

  if (creating) {

    for (const key of [
      'title',
      'slug',
      'category',
      'description',
      'publishedDate'
    ]) {

      if (!result[key]) {
        invalid(key + ' is required');
      }
    }
  }

  return result;
}

async function validateCoverImage(payload) {

  if (!payload.coverImage) return;

  const exists = await Media.exists({
    _id: payload.coverImage,
    mediaType: 'IMAGE',
    visibility: 'PUBLIC',
    archived: false,
    deletionState: {
      $nin: [
        'DELETION_PENDING',
        'DELETED'
      ]
    }
  });

  if (!exists) {
    invalid('Cover image unavailable or not approved');
  }
}

function fail(res, status, message) {

  return res.status(status).json({
    success: false,
    message
  });
}

function handleError(error, res, next) {

  if (error.code === 11000) {
    return fail(
      res, 409,
      'Publication slug already exists'
    );
  }

  if (error.code === 'INVALID_PUBLICATION') {
    return fail(res, 400, error.message);
  }

  if ([
    'ValidationError',
    'CastError',
    'StrictModeError'
  ].includes(error.name)) {

    return fail(
      res, 400,
      'Invalid publication data'
    );
  }

  next(error);
}

async function listAdmin(req, res, next) {

  try {

    const page = Math.min(
      10000,
      Math.max(
        1,
        parseInt(req.query.page, 10) || 1
      )
    );

    const limit = Math.min(
      100,
      Math.max(
        1,
        parseInt(req.query.limit, 10) || 20
      )
    );

    const filter = {};

    if ([
      'DRAFT',
      'PUBLISHED',
      'ARCHIVED',
      'PUBLISHING',
      'UNPUBLISHING',
      'DELETING'
    ].includes(req.query.status)) {

      filter.status = req.query.status;
    }

    if (categories.includes(req.query.category)) {
      filter.category = req.query.category;
    }

    if (typeof req.query.search === 'string') {

      const search = escapeRegex(
        req.query.search.trim().slice(0, 100)
      );

      if (search) {

        filter.$or = [
          {
            title: {
              $regex: search,
              $options: 'i'
            }
          },
          {
            description: {
              $regex: search,
              $options: 'i'
            }
          }
        ];
      }
    }

    const [data, total] = await Promise.all([

      Publication.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),

      Publication.countDocuments(filter)

    ]);

    res.json({
      success: true,
      data: data.map(item => item.toJSON()),
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      }
    });

  } catch (error) {
    handleError(error, res, next);
  }
}

async function getAdmin(req, res, next) {

  try {

    if (!validId(req.params.id)) {
      return fail(
        res, 400,
        'Invalid publication ID'
      );
    }

    const data = await Publication.findById(
      req.params.id
    );

    if (!data) {
      return fail(
        res, 404,
        'Publication not found'
      );
    }

    res.json({
      success: true,
      data: data.toJSON()
    });

  } catch (error) {
    handleError(error, res, next);
  }
}

async function create(req, res, next) {

  try {

    const payload = cleanPayload(req.body, true);

    await validateCoverImage(payload);

    const data = await Publication.create({
      ...payload,
      status: 'DRAFT',
      createdBy: req.user._id,
      updatedBy: req.user._id
    });

    res.status(201).json({
      success: true,
      message: 'Publication draft created',
      data: data.toJSON()
    });

  } catch (error) {
    handleError(error, res, next);
  }
}



// NOMADS_PUBLICATIONS_EDIT_V3

function mayEditPublication(status, role) {

  const admin = [
    'SUPER_ADMIN',
    'ADMIN'
  ].includes(role);

  if (status === 'DRAFT') {

    return admin || role === 'EDITOR';
  }

  if (status === 'PUBLISHED') {

    return admin;
  }

  return false;
}

async function update(req, res, next) {

  try {

    if (!validId(req.params.id)) {
      return fail(
        res, 400,
        'Invalid publication ID'
      );
    }

    const payload = cleanPayload(req.body);

    if (!Object.keys(payload).length) {
      return fail(
        res, 400,
        'No changes provided'
      );
    }

    await validateCoverImage(payload);

    const current = await Publication.findById(
      req.params.id
    );

    if (!current) {
      return fail(
        res, 404,
        'Publication not found'
      );
    }

    if (!['DRAFT', 'PUBLISHED'].includes(current.status)) {

      return fail(
        res, 409,
        'Publication status does not permit editing'
      );
    }

    if (!mayEditPublication(current.status, req.user?.role)) {

      return fail(
        res, 403,
        'Administrator approval is required to edit published publications'
      );
    }

    if (current.status === 'PUBLISHED') {

      // Preserve existing public links and storage references.

      if (
        Object.hasOwn(payload, 'slug') &&
        payload.slug !== current.slug
      ) {

        return fail(
          res, 409,
          'Unpublish the document before changing its URL slug'
        );
      }

      if (Object.hasOwn(payload, 'coverImage')) {

        return fail(
          res, 409,
          'Cover replacement requires draft status'
        );
      }
    }

    const updated = await Publication.findOneAndUpdate(
      {
        _id: current._id,
        status: current.status,
        updatedAt: current.updatedAt
      },
      {
        $set: {
          ...payload,
          updatedBy: req.user._id
        }
      },
      {
        returnDocument: 'after',
        runValidators: true
      }
    );

    if (!updated) {
      return fail(
        res, 409,
        'Publication changed. Refresh and retry.'
      );
    }

    res.json({
      success: true,
      message: current.status === 'PUBLISHED'
        ? 'Published publication updated successfully'
        : 'Publication draft updated',
      data: updated.toJSON()
    });

  } catch (error) {
    handleError(error, res, next);
  }
}

async function archive(req, res, next) {

  try {

    if (!validId(req.params.id)) {
      return fail(
        res, 400,
        'Invalid publication ID'
      );
    }

    const data = await Publication.findOneAndUpdate(
      {
        _id: req.params.id,
        status: 'DRAFT',
        'document.objectKey': null
      },
      {
        $set: {
          status: 'ARCHIVED',
          updatedBy: req.user._id
        }
      },
      {
        returnDocument: 'after',
        runValidators: true
      }
    );

    if (!data) {
      return fail(
        res, 409,
        'Only unpublished drafts may be archived'
      );
    }

    res.json({
      success: true,
      message: 'Publication archived',
      data: data.toJSON()
    });

  } catch (error) {
    handleError(error, res, next);
  }
}



// NOMADS_PUBLICATIONS_DELETE_V1

function mayDeletePublication(status, role) {

  return (

    ['SUPER_ADMIN', 'ADMIN'].includes(role) &&

    ['DRAFT', 'ARCHIVED', 'DELETING'].includes(status)

  );
}

async function cleanupPublicationFiles(
  record,
  storage = publicationStorage,
  model = Publication
) {

  if (record.document?.objectKey) {

    throw new Error(
      'Public document requires unpublish or recovery'
    );
  }

  const coverKey = record.coverObjectKey;
  const stagingName = record.stagingName;

  if (coverKey) {

    if (
      typeof coverKey !== 'string' ||
      !coverKey.startsWith('publications/covers/')
    ) {

      throw new Error(
        'Invalid publication cover reference'
      );
    }

    storage.validateObjectKey(coverKey);
  }

  if (
    stagingName &&
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.pdf$/.test(stagingName)
  ) {

    throw new Error(
      'Invalid private document reference'
    );
  }

  // Protect storage references belonging to
  // another publication.

  const otherReferences = [];

  if (coverKey) {

    otherReferences.push({
      coverObjectKey: coverKey
    });
  }

  if (stagingName) {

    otherReferences.push({
      stagingName
    });
  }

  if (otherReferences.length) {

    const shared = await model.exists({

      _id: { $ne: record._id },

      $or: otherReferences

    });

    if (shared) {

      throw new Error(
        'Storage reference is shared with another publication'
      );
    }
  }

  // Remove dedicated R2 cover only.

  if (coverKey) {

    const exists = await storage.objectExists(
      coverKey
    );

    if (exists === true) {

      await storage.deleteObject(coverKey);

    } else if (exists !== false) {

      throw new Error(
        'Unable to verify publication cover'
      );
    }

    if (
      await storage.objectExists(coverKey) !== false
    ) {

      throw new Error(
        'Publication cover removal could not be verified'
      );
    }
  }

  // Remove the dedicated private PDF.

  if (stagingName) {

    try {

      await storage.removeDraft(stagingName);

    } catch (error) {

      // Already removed files are acceptable
      // when retrying an interrupted deletion.

      if (error.code !== 'ENOENT') {

        throw error;
      }
    }
  }

  // Shared Media records are intentionally preserved.

  return true;
}

async function removePublication(req, res, next) {

  let deletionStarted = false;

  try {

    res.set('Cache-Control', 'no-store');

    if (
      !['SUPER_ADMIN', 'ADMIN'].includes(
        req.user?.role
      )
    ) {

      return fail(
        res,
        403,
        'Administrator permission required'
      );
    }

    if (!validId(req.params.id)) {

      return fail(
        res,
        400,
        'Invalid publication ID'
      );
    }

    if (
      req.body?.confirm !== 'DELETE_PUBLICATION'
    ) {

      return fail(
        res,
        400,
        'Permanent deletion confirmation required'
      );
    }

    const current = await Publication.findById(

      req.params.id

    ).select(

      '+stagingName +document.objectKey +coverObjectKey'

    );

    if (!current) {

      return fail(
        res,
        404,
        'Publication not found'
      );
    }

    if (
      !mayDeletePublication(
        current.status,
        req.user.role
      )
    ) {

      return fail(
        res,
        409,
        'Unpublish or recover the publication before deleting it'
      );
    }

    if (current.document?.objectKey) {

      return fail(
        res,
        409,
        'Public document storage requires review'
      );
    }

    if (current.status === 'DELETING') {

      const updatedTime =
        new Date(current.updatedAt).getTime();

      if (
        !Number.isFinite(updatedTime) ||
        Date.now() - updatedTime < 5 * 60 * 1000
      ) {

        return fail(
          res,
          409,
          'Deletion is in progress. Retry after five minutes if it remains incomplete.'
        );
      }
    }

    // Claim the deletion before touching storage.

    const claimed = await Publication.findOneAndUpdate(

      {

        _id: current._id,

        status: current.status,

        updatedAt: current.updatedAt,

        'document.objectKey': null

      },

      {

        $set: {

          status: 'DELETING',

          updatedBy: req.user._id

        }

      },

      {

        returnDocument: 'after',

        runValidators: true

      }

    ).select(

      '+stagingName +document.objectKey +coverObjectKey'

    );

    if (!claimed) {

      return fail(
        res,
        409,
        'Publication changed. Refresh and retry.'
      );
    }

    deletionStarted = true;

    await cleanupPublicationFiles(claimed);

    // Finalize only after successful storage cleanup.

    const deleted = await Publication.deleteOne({

      _id: claimed._id,

      status: 'DELETING',

      updatedAt: claimed.updatedAt,

      'document.objectKey': null

    });

    if (deleted.deletedCount !== 1) {

      throw new Error(
        'Deletion finalization requires review'
      );
    }

    return res.json({

      success: true,

      message: 'Publication permanently deleted',

      data: {

        id: String(claimed._id)

      }

    });

  } catch (error) {

    if (deletionStarted) {

      console.error(
        '[PUBLICATIONS] Deletion requires retry',
        {
          code: error.name || 'StorageError',
          status: error.$metadata?.httpStatusCode || null
        }
      );

      return fail(
        res,
        503,
        'Deletion incomplete. Refresh and retry when permitted.'
      );
    }

    handleError(error, res, next);
  }
}

module.exports = {
  removePublication,
  mayDeletePublication,
  cleanupPublicationFiles,
  mayEditPublication,
  listAdmin,
  getAdmin,
  create,
  update,
  archive,
  cleanPayload,
  slugify,
  escapeRegex
};
