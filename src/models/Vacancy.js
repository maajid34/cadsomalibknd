const mongoose = require('mongoose');

const {
    text,
    makeSchema
} = require('./contentSchema');

// NOMADS_CAREERS_MODEL_V1

const EMPLOYMENT_TYPES = Object.freeze([
    'Full-time',
    'Part-time',
    'Fixed-term',
    'Consultancy',
    'Internship',
    'Volunteer'
]);

const CAREERS_TIMEZONE = 'Africa/Nairobi';

function isValidEmail(value) {

    if (typeof value !== 'string') return false;

    if (value.length > 254) return false;

    const parts = value.split('@');

    if (parts.length !== 2) return false;

    if (parts[0].length > 64) return false;

    return /^[a-z0-9]+(?:[._+-][a-z0-9]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i
        .test(value);
}

function isValidDeadline(value) {

    if (
        typeof value !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value)
    ) {
        return false;
    }

    const date = new Date(
        value + 'T00:00:00.000Z'
    );

    return (
        !Number.isNaN(date.getTime()) &&
        date.toISOString().slice(0, 10) === value
    );
}

function dateKeyAt(value = new Date()) {

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {

        throw new TypeError('Invalid date');
    }

    const parts = new Intl.DateTimeFormat(
        'en-GB',
        {
            timeZone: CAREERS_TIMEZONE,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        }
    ).formatToParts(date);

    const output = Object.fromEntries(
        parts.map(item => [
            item.type,
            item.value
        ])
    );

    return (
        output.year + '-' +
        output.month + '-' +
        output.day
    );
}

const schema = makeSchema({

    title: text(200, true),

    slug: {
        type: String,
        required: true,
        unique: true,
        trim: true,
        lowercase: true,
        maxlength: 180,
        match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/
    },

    department: text(150, true),

    location: text(200, true),

    employmentType: {
        type: String,
        required: true,
        enum: EMPLOYMENT_TYPES,
        index: true
    },

    referenceNumber: {
        type: String,
        trim: true,
        maxlength: 80,
        default: ''
    },

    summary: {
        ...text(1000),
        default: ''
    },

    description: text(20000, true),

    responsibilities: {
        ...text(15000),
        default: ''
    },

    qualifications: {
        ...text(15000),
        default: ''
    },

    applicationEmail: {
        type: String,
        required: true,
        trim: true,
        maxlength: 254,
        validate: {
            validator: isValidEmail,
            message: 'A valid application email is required'
        }
    },

    applicationInstructions: {
        ...text(5000),
        default: ''
    },

    applicationDeadline: {
        type: String,
        required: true,
        trim: true,
        index: true,
        validate: {
            validator: isValidDeadline,
            message: 'Application deadline must be a valid YYYY-MM-DD date'
        }
    },

    closedAt: {
        type: Date,
        default: null
    },

    publishedAt: {
        type: Date,
        default: null
    }

});

schema.index({
    status: 1,
    closedAt: 1,
    applicationDeadline: 1
});

schema.index({
    status: 1,
    employmentType: 1,
    applicationDeadline: 1
});

schema.statics.EMPLOYMENT_TYPES =
    EMPLOYMENT_TYPES;

schema.statics.CAREERS_TIMEZONE =
    CAREERS_TIMEZONE;

schema.statics.dateKeyAt =
    dateKeyAt;

schema.methods.isOpenAt = function(
    value = new Date()
) {

    return (
        this.status === 'PUBLISHED' &&
        !this.closedAt &&
        isValidDeadline(
            this.applicationDeadline
        ) &&
        this.applicationDeadline >= dateKeyAt(value)
    );
};

module.exports = mongoose.model(
    'Vacancy',
    schema
);
