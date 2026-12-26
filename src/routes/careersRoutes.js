const express = require('express');

const {
    protect,
    authorize
} = require('../middleware/auth');

const controller = require(
    '../controllers/careersController'
);

// NOMADS_CAREERS_ROUTES_V1

const router = express.Router();

const editor = authorize(
    'SUPER_ADMIN',
    'ADMIN',
    'EDITOR'
);

const admin = authorize(
    'SUPER_ADMIN',
    'ADMIN'
);

router.get(
    '/admin/careers',
    protect,
    editor,
    controller.listAdmin
);

router.get(
    '/admin/careers/:id',
    protect,
    editor,
    controller.getAdmin
);

router.post(
    '/admin/careers',
    protect,
    editor,
    controller.create
);

router.patch(
    '/admin/careers/:id',
    protect,
    editor,
    controller.update
);

router.post(
    '/admin/careers/:id/publish',
    protect,
    admin,
    controller.publish
);

router.post(
    '/admin/careers/:id/unpublish',
    protect,
    admin,
    controller.unpublish
);

router.post(
    '/admin/careers/:id/close',
    protect,
    admin,
    controller.close
);

router.post(
    '/admin/careers/:id/reopen',
    protect,
    admin,
    controller.reopen
);

router.delete(
    '/admin/careers/:id',
    protect,
    admin,
    controller.remove
);

router.get(
    '/public/careers',
    controller.listPublic
);

router.get(
    '/public/careers/:slug',
    controller.getPublic
);

module.exports = router;
