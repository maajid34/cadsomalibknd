const express = require('express');

const {
  protect,
  authorize
} = require('../middleware/auth');

const controller = require('../controllers/teamController');

const router = express.Router();

const editor = authorize(
  'SUPER_ADMIN', 'ADMIN', 'EDITOR'
);

const admin = authorize(
  'SUPER_ADMIN', 'ADMIN'
);

router.get(
  '/admin/team',
  protect,
  editor,
  controller.listAdmin
);

router.get(
  '/admin/team/:id',
  protect,
  editor,
  controller.getAdmin
);

router.post(
  '/admin/team',
  protect,
  editor,
  controller.create
);

router.patch(
  '/admin/team/:id',
  protect,
  editor,
  controller.update
);

router.post(
  '/admin/team/:id/publish',
  protect,
  admin,
  controller.publish
);

router.post(
  '/admin/team/:id/unpublish',
  protect,
  admin,
  controller.unpublish
);

router.delete(
  '/admin/team/:id',
  protect,
  admin,
  controller.remove
);

router.get(
  '/public/team',
  controller.listPublic
);

router.get(
  '/public/team/:slug',
  controller.getPublic
);

module.exports = router;
