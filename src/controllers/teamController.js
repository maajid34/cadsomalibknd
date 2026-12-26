const mongoose = require('mongoose');

const TeamMember = require('../models/TeamMember');
const Media = require('../models/Media');

const ADMIN_ROLES = new Set([
  'SUPER_ADMIN',
  'ADMIN'
]);

const EDITOR_ROLES = new Set([
  'SUPER_ADMIN',
  'ADMIN',
  'EDITOR'
]);

const allowedFields = new Set([
  'fullName',
  'slug',
  'position',
  'category',
  'profileImage',
  'shortBiography',
  'biography',
  'linkedinUrl',
  'displayOrder'
]);

const categories = TeamMember.TEAM_CATEGORIES;

function fail(status, message) {
  const error = new Error(message);
  error.httpStatus = status;
  throw error;
}

function actor(req) {
  const id = req.user?._id || req.user?.id;

  if (!mongoose.isObjectIdOrHexString(id)) {
    fail(401, 'Authentication required');
  }

  return id;
}

function requireAdmin(req) {
  if (!ADMIN_ROLES.has(req.user?.role)) {
    fail(403, 'Administrator access required');
  }
}

function validId(value) {
  if (!mongoose.isObjectIdOrHexString(value)) {
    fail(400, 'Invalid team member ID');
  }
}

function validSlug(value) {
  return typeof value === 'string' &&
    value.length <= 180 &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

function slugify(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 180)
    .replace(/-+$/g, '');
}

function canEdit(status, role) {
  if (status === 'DRAFT') {
    return EDITOR_ROLES.has(role);
  }

  if (status === 'PUBLISHED') {
    return ADMIN_ROLES.has(role);
  }

  return false;
}

function cleanPayload(body, creating = false) {
  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body)
  ) {
    fail(400, 'Invalid request body');
  }

  const output = {};

  for (const key of Object.keys(body)) {
    if (!allowedFields.has(key)) {
      fail(400, 'Unsupported field: ' + key);
    }

    const value = body[key];

    if (key === 'profileImage') {
      if (
        value !== null &&
        (
          typeof value !== 'string' ||
          !mongoose.isObjectIdOrHexString(value)
        )
      ) {
        fail(400, 'Invalid profile image reference');
      }

      output[key] = value;
      continue;
    }

    if (key === 'displayOrder') {
      if (
        typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < 0 ||
        value > 9999
      ) {
        fail(400, 'Invalid display order');
      }

      output[key] = value;
      continue;
    }

    if (typeof value !== 'string') {
      fail(400, 'Invalid value for ' + key);
    }

    output[key] = value.trim();
  }

  if (creating) {
    if (!output.fullName || !output.position) {
      fail(400, 'Full name and position are required');
    }

    if (!output.slug) {
      output.slug = slugify(output.fullName);
    }

    if (!output.category) {
      fail(400, 'Team category is required');
    }
  }

  if (
    Object.hasOwn(output, 'slug') &&
    !validSlug(output.slug)
  ) {
    fail(400, 'Invalid team member slug');
  }

  if (
    Object.hasOwn(output, 'category') &&
    !categories.includes(output.category)
  ) {
    fail(400, 'Invalid team category');
  }

  if (!Object.keys(output).length) {
    fail(400, 'No editable fields provided');
  }

  return output;
}

async function verifyPhoto(id, published) {
  if (!id) return;

  const filter = {
    _id: id,
    mediaType: 'IMAGE',
    category: 'team',
    archived: false,
    deletionState: 'ACTIVE'
  };

  if (published) {
    filter.visibility = 'PUBLIC';
  }

  const exists = await Media.exists(filter);

  if (!exists) {
    fail(
      400,
      published
        ? 'Published members require an active public profile image'
        : 'Profile image is missing or unavailable'
    );
  }
}

function parseInteger(value, fallback, min, max) {
  if (value === undefined) return fallback;

  if (
    typeof value !== 'string' ||
    !/^\d+$/.test(value)
  ) {
    fail(400, 'Invalid pagination value');
  }

  const number = Number(value);

  if (
    !Number.isSafeInteger(number) ||
    number < min ||
    number > max
  ) {
    fail(400, 'Pagination value out of range');
  }

  return number;
}

function escapeRegex(value) {
  return value.replace(
    /[.*+?^$(){}|[\]\\]/g,
    '\\$&'
  );
}

function listOptions(query, publicOnly) {
  const permitted = new Set([
    'page',
    'limit',
    'category',
    'search'
  ]);

  if (!publicOnly) permitted.add('status');

  for (const key of Object.keys(query)) {
    if (!permitted.has(key)) {
      fail(400, 'Unsupported filter: ' + key);
    }
  }

  const filter = {};

  if (publicOnly) {
    filter.status = 'PUBLISHED';
  } else if (query.status !== undefined) {
    if (
      !['DRAFT', 'PUBLISHED'].includes(query.status)
    ) {
      fail(400, 'Invalid status filter');
    }

    filter.status = query.status;
  }

  if (query.category !== undefined) {
    if (!categories.includes(query.category)) {
      fail(400, 'Invalid category filter');
    }

    filter.category = query.category;
  }

  if (query.search !== undefined) {
    if (
      typeof query.search !== 'string' ||
      query.search.length > 100
    ) {
      fail(400, 'Invalid search value');
    }

    const search = query.search.trim();

    if (search) {
      const regex = new RegExp(
        escapeRegex(search),
        'i'
      );

      filter.$or = [
        { fullName: regex },
        { position: regex }
      ];
    }
  }

  return {
    filter,
    page: parseInteger(query.page, 1, 1, 10000),
    limit: parseInteger(query.limit, 20, 1, 100)
  };
}

function adminRecord(record) {
  return {
    id: String(record._id),
    _id: String(record._id),
    fullName: record.fullName,
    slug: record.slug,
    position: record.position,
    category: record.category,
    profileImage: record.profileImage
      ? String(record.profileImage)
      : null,
    shortBiography: record.shortBiography || '',
    biography: record.biography || '',
    linkedinUrl: record.linkedinUrl || '',
    displayOrder: record.displayOrder,
    status: record.status,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt
  };
}

function publicRecord(record, publicImages) {
  const imageId = record.profileImage
    ? String(record.profileImage)
    : null;

  return {
    id: String(record._id),
    fullName: record.fullName,
    slug: record.slug,
    position: record.position,
    category: record.category,
    shortBiography: record.shortBiography || '',
    biography: record.biography || '',
    linkedinUrl: record.linkedinUrl || '',
    displayOrder: record.displayOrder,
    profileImage: imageId && publicImages.has(imageId)
      ? {
          id: imageId,
          url: '/api/public/media/' + imageId + '/file'
        }
      : null
  };
}

async function publicImagesFor(records) {
  const ids = [
    ...new Set(
      records
        .filter(item => item.profileImage)
        .map(item => String(item.profileImage))
    )
  ];

  if (!ids.length) return new Set();

  const images = await Media.find({
    _id: { $in: ids },
    mediaType: 'IMAGE',
    category: 'team',
    visibility: 'PUBLIC',
    archived: false,
    deletionState: 'ACTIVE'
  }).select('_id').lean();

  return new Set(
    images.map(item => String(item._id))
  );
}

async function list(req, res, publicOnly) {
  const { filter, page, limit } = listOptions(
    req.query,
    publicOnly
  );

  const [records, total] = await Promise.all([
    TeamMember.find(filter)
      .sort({
        category: 1,
        displayOrder: 1,
        fullName: 1,
        _id: 1
      })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),

    TeamMember.countDocuments(filter)
  ]);

  let data;

  if (publicOnly) {
    const images = await publicImagesFor(records);

    data = records.map(record =>
      publicRecord(record, images)
    );
  } else {
    data = records.map(adminRecord);
  }

  return res.json({
    success: true,
    data,
    pagination: {
      page,
      limit,
      total,
      pages: Math.ceil(total / limit)
    }
  });
}

async function loadMember(id) {
  validId(id);

  const record = await TeamMember.findById(id);

  if (!record) {
    fail(404, 'Team member not found');
  }

  return record;
}

function versionFilter(record) {
  return {
    _id: record._id,
    status: record.status,
    __v: record.__v
  };
}

async function conditionalUpdate(record, values) {
  const updated = await TeamMember.findOneAndUpdate(
    versionFilter(record),
    {
      $set: values,
      $inc: { __v: 1 }
    },
    {
      new: true,
      runValidators: true
    }
  );

  if (!updated) {
    fail(409, 'Team member changed. Refresh and try again');
  }

  return updated;
}

async function listAdmin(req, res) {
  return list(req, res, false);
}

async function getAdmin(req, res) {
  const record = await loadMember(req.params.id);

  return res.json({
    success: true,
    data: adminRecord(record)
  });
}

async function create(req, res) {
  const userId = actor(req);

  const values = cleanPayload(
    req.body,
    true
  );

  const record = new TeamMember({
    ...values,
    status: 'DRAFT',
    createdBy: userId,
    updatedBy: userId
  });

  await record.validate();

  await verifyPhoto(
    record.profileImage,
    false
  );

  await record.save();

  return res.status(201).json({
    success: true,
    data: adminRecord(record)
  });
}

async function update(req, res) {
  const userId = actor(req);

  const values = cleanPayload(req.body);

  const record = await loadMember(req.params.id);

  if (!canEdit(record.status, req.user?.role)) {
    fail(403, 'You cannot edit this team member');
  }

  if (
    record.status === 'PUBLISHED' &&
    Object.hasOwn(values, 'slug') &&
    values.slug !== record.slug
  ) {
    fail(409, 'Unpublish before changing the public slug');
  }

  const candidate = new TeamMember({
    ...record.toObject(),
    ...values,
    updatedBy: userId
  });

  await candidate.validate();

  await verifyPhoto(
    candidate.profileImage,
    record.status === 'PUBLISHED'
  );

  const updated = await conditionalUpdate(
    record,
    {
      ...values,
      updatedBy: userId
    }
  );

  return res.json({
    success: true,
    data: adminRecord(updated)
  });
}

async function publish(req, res) {
  requireAdmin(req);

  const userId = actor(req);
  const record = await loadMember(req.params.id);

  if (record.status !== 'DRAFT') {
    fail(409, 'Only draft members can be published');
  }

  await record.validate();

  await verifyPhoto(
    record.profileImage,
    true
  );

  const updated = await conditionalUpdate(
    record,
    {
      status: 'PUBLISHED',
      updatedBy: userId
    }
  );

  return res.json({
    success: true,
    data: adminRecord(updated)
  });
}

async function unpublish(req, res) {
  requireAdmin(req);

  const userId = actor(req);
  const record = await loadMember(req.params.id);

  if (record.status !== 'PUBLISHED') {
    fail(409, 'Member is not published');
  }

  const updated = await conditionalUpdate(
    record,
    {
      status: 'DRAFT',
      updatedBy: userId
    }
  );

  return res.json({
    success: true,
    data: adminRecord(updated)
  });
}

async function remove(req, res) {
  requireAdmin(req);

  if (req.body?.confirm !== true) {
    fail(400, 'Explicit deletion confirmation required');
  }

  const record = await loadMember(req.params.id);

  if (record.status !== 'DRAFT') {
    fail(409, 'Unpublish before deleting this member');
  }

  const result = await TeamMember.deleteOne(
    versionFilter(record)
  );

  if (result.deletedCount !== 1) {
    fail(409, 'Team member changed. Refresh and try again');
  }

  return res.json({
    success: true,
    message: 'Team member deleted'
  });
}

async function listPublic(req, res) {
  return list(req, res, true);
}

async function getPublic(req, res) {
  if (!validSlug(req.params.slug)) {
    fail(400, 'Invalid team member reference');
  }

  const record = await TeamMember.findOne({
    slug: req.params.slug,
    status: 'PUBLISHED'
  }).lean();

  if (!record) {
    fail(404, 'Team member not found');
  }

  const images = await publicImagesFor([record]);

  return res.json({
    success: true,
    data: publicRecord(record, images)
  });
}

function handle(handler) {
  return async (req, res, next) => {
    try {
      await handler(req, res);
    } catch (error) {
      if (res.headersSent) return next(error);

      if (error.httpStatus) {
        return res.status(error.httpStatus).json({
          success: false,
          message: error.message
        });
      }

      if (error.code === 11000) {
        return res.status(409).json({
          success: false,
          message: 'Team member slug already exists'
        });
      }

      if (
        ['ValidationError', 'CastError', 'StrictModeError']
          .includes(error.name)
      ) {
        return res.status(400).json({
          success: false,
          message: 'Invalid team member data'
        });
      }

      return next(error);
    }
  };
}

module.exports = {
  listAdmin: handle(listAdmin),
  getAdmin: handle(getAdmin),
  create: handle(create),
  update: handle(update),
  publish: handle(publish),
  unpublish: handle(unpublish),
  remove: handle(remove),
  listPublic: handle(listPublic),
  getPublic: handle(getPublic),

  helpers: {
    canEdit,
    cleanPayload,
    listOptions,
    publicRecord,
    slugify,
    escapeRegex
  }
};
