const Vacancy = require('../models/Vacancy');

// NOMADS_CAREERS_CRUD_V1

const ADMIN_ROLES = new Set([
    'SUPER_ADMIN',
    'ADMIN'
]);

const EDITOR_ROLES = new Set([
    'SUPER_ADMIN',
    'ADMIN',
    'EDITOR'
]);

const EDITABLE_FIELDS = new Set([
    'title',
    'slug',
    'department',
    'location',
    'employmentType',
    'referenceNumber',
    'summary',
    'description',
    'responsibilities',
    'qualifications',
    'applicationEmail',
    'applicationInstructions',
    'applicationDeadline'
]);

const PUBLIC_FIELDS = [
    'title',
    'slug',
    'department',
    'location',
    'employmentType',
    'referenceNumber',
    'summary',
    'description',
    'responsibilities',
    'qualifications',
    'applicationDeadline',
    'applicationInstructions',
    'applicationEmail',
    'publishedAt'
];

function fail(status, message) {

    const error = new Error(message);

    error.httpStatus = status;

    throw error;
}

function endpoint(handler) {

    return async function(req, res) {

        try {

            await handler(req, res);

        } catch (error) {

            if (error.httpStatus) {

                return res.status(
                    error.httpStatus
                ).json({
                    success: false,
                    message: error.message
                });
            }

            if (error.code === 11000) {

                return res.status(409).json({
                    success: false,
                    message: 'A vacancy with that slug already exists'
                });
            }

            if (
                error.name === 'ValidationError' ||
                error.name === 'CastError' ||
                error.name === 'StrictModeError'
            ) {

                return res.status(400).json({
                    success: false,
                    message: 'Invalid vacancy data'
                });
            }

            console.error(
                '[CAREERS] Unexpected error:',
                error.name
            );

            return res.status(500).json({
                success: false,
                message: 'Unable to process vacancy request'
            });
        }
    };
}

function ensureRole(req, roles) {

    if (!roles.has(req.user?.role)) {

        fail(403, 'Access denied');
    }
}

function userId(req) {

    const value = String(
        req.user?._id ||
        req.user?.id ||
        ''
    );

    if (!/^[a-f0-9]{24}$/i.test(value)) {

        fail(401, 'Invalid user identity');
    }

    return value;
}

function validId(value) {

    if (
        typeof value !== 'string' ||
        !/^[a-f0-9]{24}$/i.test(value)
    ) {

        fail(400, 'Invalid vacancy identifier');
    }

    return value;
}

function validSlug(value) {

    if (
        typeof value !== 'string' ||
        value.length > 180 ||
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
    ) {

        fail(400, 'Invalid vacancy reference');
    }

    return value;
}

function slugify(value) {

    return String(value || '')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 180)
        .replace(/-+$/g, '');
}

function plainBody(body) {

    if (
        !body ||
        typeof body !== 'object' ||
        Array.isArray(body)
    ) {

        fail(400, 'Invalid request body');
    }

    return body;
}

function validateVersion(value) {

    if (
        !Number.isSafeInteger(value) ||
        value < 0
    ) {

        fail(400, 'A valid record version is required');
    }

    return value;
}

function editablePayload(body, updating = false) {

    const payload = plainBody(body);

    const output = {};

    for (const key of Object.keys(payload)) {

        if (updating && key === 'version') {

            continue;
        }

        if (!EDITABLE_FIELDS.has(key)) {

            fail(400, 'Unsupported vacancy field');
        }

        if (typeof payload[key] !== 'string') {

            fail(400, 'Vacancy field must be text');
        }

        output[key] = payload[key].trim();
    }

    if (!updating && !output.slug) {

        output.slug = slugify(output.title);
    }

    if (Object.hasOwn(output, 'slug')) {

        validSlug(output.slug);
    }

    if (
        !Object.keys(output).length
    ) {

        fail(400, 'No editable fields supplied');
    }

    return output;
}

function canEdit(record, role) {

    if (record.status === 'DRAFT') {

        return EDITOR_ROLES.has(role);
    }

    if (record.status === 'PUBLISHED') {

        return ADMIN_ROLES.has(role);
    }

    return false;
}

function isOpen(record, now = new Date()) {

    return (
        record.status === 'PUBLISHED' &&
        !record.closedAt &&
        typeof record.applicationDeadline === 'string' &&
        record.applicationDeadline >= Vacancy.dateKeyAt(now)
    );
}

function availability(record, now = new Date()) {

    if (record.status !== 'PUBLISHED') {

        return 'DRAFT';
    }

    return isOpen(record, now)
        ? 'OPEN'
        : 'CLOSED';
}

function adminRecord(record) {

    const output = {
        _id: String(record._id),
        status: record.status,
        version: record.__v ?? 0,
        closedAt: record.closedAt || null,
        publishedAt: record.publishedAt || null,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        availability: availability(record),
        isOpen: isOpen(record)
    };

    for (const key of EDITABLE_FIELDS) {

        output[key] = record[key] ?? '';
    }

    return output;
}

function publicRecord(record) {

    const now = new Date();

    const open = isOpen(record, now);

    const output = {
        id: String(record._id),
        isOpen: open,
        availability: availability(record, now)
    };

    for (const key of PUBLIC_FIELDS) {

        output[key] = record[key] ?? '';
    }

    if (!open) {

        delete output.applicationEmail;
        delete output.applicationInstructions;
    }

    return output;
}

function parseInteger(value, fallback, max) {

    if (value === undefined) return fallback;

    if (
        typeof value !== 'string' ||
        !/^[1-9]\d*$/.test(value)
    ) {

        fail(400, 'Invalid pagination parameter');
    }

    const number = Number(value);

    if (
        !Number.isSafeInteger(number) ||
        number > max
    ) {

        fail(400, 'Pagination limit exceeded');
    }

    return number;
}

function escapeRegex(value) {

    return value.replace(
        /[.*+?^$(){}|[\]\\]/g,
        '\\$&'
    );
}

function parseListQuery(query, publicOnly = false) {

    const supported = new Set([
        'page',
        'limit',
        'search',
        'employmentType'
    ]);

    if (!publicOnly) {

        supported.add('status');
    }

    for (const key of Object.keys(query)) {

        if (
            !supported.has(key) ||
            typeof query[key] !== 'string'
        ) {

            fail(400, 'Unsupported query parameter');
        }
    }

    const page = parseInteger(
        query.page,
        1,
        10000
    );

    const limit = parseInteger(
        query.limit,
        12,
        100
    );

    const filter = publicOnly
        ? {
            status: 'PUBLISHED',
            closedAt: null,
            applicationDeadline: {
                $gte: Vacancy.dateKeyAt()
            }
        }
        : {};

    if (query.status !== undefined) {

        if (
            !['DRAFT', 'PUBLISHED'].includes(
                query.status
            )
        ) {

            fail(400, 'Invalid vacancy status');
        }

        filter.status = query.status;
    }

    if (query.employmentType !== undefined) {

        if (
            !Vacancy.EMPLOYMENT_TYPES.includes(
                query.employmentType
            )
        ) {

            fail(400, 'Invalid employment type');
        }

        filter.employmentType =
            query.employmentType;
    }

    if (query.search !== undefined) {

        const search = query.search.trim();

        if (search.length > 100) {

            fail(400, 'Search is too long');
        }

        if (search) {

            const regex = new RegExp(
                escapeRegex(search),
                'i'
            );

            filter.$or = [
                { title: regex },
                { department: regex },
                { location: regex },
                { referenceNumber: regex }
            ];
        }
    }

    return {
        filter,
        page,
        limit,
        skip: (page - 1) * limit
    };
}

async function findAdminRecord(id) {

    const record = await Vacancy.findById(
        validId(id)
    );

    if (!record) {

        fail(404, 'Vacancy not found');
    }

    return record;
}

function checkVersion(record, version) {

    validateVersion(version);

    if ((record.__v ?? 0) !== version) {

        fail(
            409,
            'Vacancy was changed. Refresh and try again.'
        );
    }
}

function versionFilter(record) {

    return {
        _id: record._id,
        status: record.status,
        __v: record.__v ?? 0
    };
}

async function conditionalUpdate(record, values) {

    const updated = await Vacancy.findOneAndUpdate(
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

        fail(
            409,
            'Vacancy changed during the operation'
        );
    }

    return updated;
}

async function listRecords(req, res, publicOnly) {

    const {
        filter,
        page,
        limit,
        skip
    } = parseListQuery(
        req.query,
        publicOnly
    );

    const sort = publicOnly
        ? {
            applicationDeadline: 1,
            publishedAt: -1,
            _id: 1
        }
        : {
            updatedAt: -1,
            _id: 1
        };

    const [records, total] = await Promise.all([

        Vacancy.find(filter)
            .sort(sort)
            .skip(skip)
            .limit(limit)
            .lean(),

        Vacancy.countDocuments(filter)

    ]);

    const serializer = publicOnly
        ? publicRecord
        : adminRecord;

    res.json({
        success: true,
        data: records.map(serializer),
        pagination: {
            page,
            limit,
            total,
            pages: Math.ceil(total / limit)
        }
    });
}

function actionBody(body, deleting = false) {

    const payload = plainBody(body);

    const supported = deleting
        ? ['version', 'confirm']
        : ['version'];

    for (const key of Object.keys(payload)) {

        if (!supported.includes(key)) {

            fail(400, 'Unsupported action field');
        }
    }

    validateVersion(payload.version);

    if (deleting && payload.confirm !== true) {

        fail(400, 'Explicit deletion confirmation required');
    }

    return payload;
}

const listAdmin = endpoint(async (req, res) => {

    ensureRole(req, EDITOR_ROLES);

    await listRecords(req, res, false);
});

const getAdmin = endpoint(async (req, res) => {

    ensureRole(req, EDITOR_ROLES);

    const record = await findAdminRecord(
        req.params.id
    );

    res.json({
        success: true,
        data: adminRecord(record)
    });
});

const create = endpoint(async (req, res) => {

    ensureRole(req, EDITOR_ROLES);

    const actor = userId(req);

    const values = editablePayload(req.body);

    const record = new Vacancy({
        ...values,
        status: 'DRAFT',
        createdBy: actor,
        updatedBy: actor
    });

    await record.validate();

    await record.save();

    res.status(201).json({
        success: true,
        data: adminRecord(record)
    });
});

const update = endpoint(async (req, res) => {

    ensureRole(req, EDITOR_ROLES);

    const actor = userId(req);

    const values = editablePayload(
        req.body,
        true
    );

    const version = validateVersion(
        req.body.version
    );

    const record = await findAdminRecord(
        req.params.id
    );

    if (!canEdit(record, req.user.role)) {

        fail(403, 'Vacancy editing is not permitted');
    }

    checkVersion(record, version);

    if (
        (record.status === 'PUBLISHED' ||
            record.publishedAt) &&
        values.slug !== undefined &&
        values.slug !== record.slug
    ) {

        fail(409, 'Published vacancy URL cannot be changed');
    }

    const candidate = new Vacancy({
        ...record.toObject(),
        ...values,
        updatedBy: actor
    });

    await candidate.validate();

    const cleanValues = {};

    for (const key of Object.keys(values)) {

        cleanValues[key] = candidate[key];
    }

    cleanValues.updatedBy = actor;

    const updated = await conditionalUpdate(
        record,
        cleanValues
    );

    res.json({
        success: true,
        data: adminRecord(updated)
    });
});

const publish = endpoint(async (req, res) => {

    ensureRole(req, ADMIN_ROLES);

    const actor = userId(req);

    const body = actionBody(req.body);

    const record = await findAdminRecord(
        req.params.id
    );

    checkVersion(record, body.version);

    if (record.status !== 'DRAFT') {

        fail(409, 'Only draft vacancies can be published');
    }

    if (
        record.applicationDeadline < Vacancy.dateKeyAt()
    ) {

        fail(409, 'Application deadline has expired');
    }

    await record.validate();

    const updated = await conditionalUpdate(
        record,
        {
            status: 'PUBLISHED',
            publishedAt: new Date(),
            closedAt: null,
            updatedBy: actor
        }
    );

    res.json({
        success: true,
        data: adminRecord(updated)
    });
});

const unpublish = endpoint(async (req, res) => {

    ensureRole(req, ADMIN_ROLES);

    const actor = userId(req);

    const body = actionBody(req.body);

    const record = await findAdminRecord(
        req.params.id
    );

    checkVersion(record, body.version);

    if (record.status !== 'PUBLISHED') {

        fail(409, 'Vacancy is not published');
    }

    const updated = await conditionalUpdate(
        record,
        {
            status: 'DRAFT',
            updatedBy: actor
        }
    );

    res.json({
        success: true,
        data: adminRecord(updated)
    });
});

const close = endpoint(async (req, res) => {

    ensureRole(req, ADMIN_ROLES);

    const actor = userId(req);

    const body = actionBody(req.body);

    const record = await findAdminRecord(
        req.params.id
    );

    checkVersion(record, body.version);

    if (
        record.status !== 'PUBLISHED' ||
        record.closedAt
    ) {

        fail(409, 'Vacancy cannot be closed');
    }

    const updated = await conditionalUpdate(
        record,
        {
            closedAt: new Date(),
            updatedBy: actor
        }
    );

    res.json({
        success: true,
        data: adminRecord(updated)
    });
});

const reopen = endpoint(async (req, res) => {

    ensureRole(req, ADMIN_ROLES);

    const actor = userId(req);

    const body = actionBody(req.body);

    const record = await findAdminRecord(
        req.params.id
    );

    checkVersion(record, body.version);

    if (
        record.status !== 'PUBLISHED' ||
        !record.closedAt
    ) {

        fail(409, 'Vacancy is not manually closed');
    }

    if (
        record.applicationDeadline < Vacancy.dateKeyAt()
    ) {

        fail(409, 'Extend the application deadline first');
    }

    const updated = await conditionalUpdate(
        record,
        {
            closedAt: null,
            updatedBy: actor
        }
    );

    res.json({
        success: true,
        data: adminRecord(updated)
    });
});

const remove = endpoint(async (req, res) => {

    ensureRole(req, ADMIN_ROLES);

    const body = actionBody(req.body, true);

    const record = await findAdminRecord(
        req.params.id
    );

    checkVersion(record, body.version);

    if (record.status !== 'DRAFT') {

        fail(409, 'Unpublish the vacancy before deleting it');
    }

    const result = await Vacancy.deleteOne(
        versionFilter(record)
    );

    if (result.deletedCount !== 1) {

        fail(409, 'Vacancy changed during deletion');
    }

    res.json({
        success: true,
        message: 'Vacancy deleted'
    });
});

const listPublic = endpoint(async (req, res) => {

    res.set('Cache-Control', 'no-store');

    await listRecords(req, res, true);
});

const getPublic = endpoint(async (req, res) => {

    res.set('Cache-Control', 'no-store');

    if (Object.keys(req.query).length) {

        fail(400, 'Unsupported query parameter');
    }

    const slug = validSlug(
        req.params.slug
    );

    const record = await Vacancy.findOne({
        slug,
        status: 'PUBLISHED'
    }).lean();

    if (!record) {

        fail(404, 'Vacancy not found');
    }

    res.json({
        success: true,
        data: publicRecord(record)
    });
});

module.exports = {
    listAdmin,
    getAdmin,
    create,
    update,
    publish,
    unpublish,
    close,
    reopen,
    remove,
    listPublic,
    getPublic,
    _test: {
        editablePayload,
        parseListQuery,
        canEdit,
        publicRecord,
        adminRecord,
        actionBody,
        checkVersion,
        versionFilter,
        isOpen
    }
};
