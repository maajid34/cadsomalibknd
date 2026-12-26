
'use strict';

// NOMADS_PUBLICATIONS_RECOVERY_INSPECTION_V1

const express = require('express');

const Publication = require(
  '../models/Publication'
);

const storage = require(
  '../services/publicationStorage'
);

const {
  protect,
  authorize
} = require('../middleware/auth');

const router = express.Router();

const admin = authorize(
  'SUPER_ADMIN',
  'ADMIN'
);

const interruptedStates = [
  'PUBLISHING',
  'UNPUBLISHING'
];

function validId(value) {
  return (
    typeof value === 'string' &&
    /^[a-f0-9]{24}$/i.test(value)
  );
}

function recommendation({
  status,
  privateCopyValid,
  objectExists
}) {

  if (!privateCopyValid) {
    return 'PRIVATE_DOCUMENT_REVIEW_REQUIRED';
  }

  if (objectExists === null) {
    return 'R2_CONNECTION_REVIEW_REQUIRED';
  }

  if (status === 'PUBLISHING') {

    return objectExists
      ? 'VERIFY_OBJECT_BEFORE_FINALIZATION'
      : 'REVIEW_BEFORE_RETURNING_TO_DRAFT';
  }

  if (status === 'UNPUBLISHING') {

    return objectExists
      ? 'PUBLIC_OBJECT_REMOVAL_REQUIRED'
      : 'VERIFY_CDN_BEFORE_DRAFT_FINALIZATION';
  }

  return 'NO_INTERRUPTED_OPERATION';
}

router.get(

  '/admin/publication-recovery',

  protect,

  admin,

  async (req, res, next) => {

    try {

      const records = await Publication.find({

        status: {
          $in: interruptedStates
        }

      })
        .select('title slug status updatedAt')
        .sort({ updatedAt: 1 })
        .limit(100);

      res.set('Cache-Control', 'no-store');

      res.json({

        success: true,

        data: records,

        message:
          'Read-only interrupted publication inspection'

      });

    } catch (error) {

      next(error);
    }
  }
);

router.get(

  '/admin/publication-recovery/:id',

  protect,

  admin,

  async (req, res, next) => {

    try {

      if (!validId(req.params.id)) {

        return res.status(400).json({
          success: false,
          message: 'Invalid publication ID'
        });
      }

      const record = await Publication.findById(
        req.params.id
      ).select(
        '+stagingName +document.objectKey'
      );

      if (!record) {

        return res.status(404).json({
          success: false,
          message: 'Publication not found'
        });
      }

      if (!interruptedStates.includes(
        record.status
      )) {

        return res.status(409).json({
          success: false,
          message: 'Publication has no interrupted operation'
        });
      }

      let privateCopyValid = false;
      let publicObjectExists = null;

      if (record.stagingName) {

        try {

          const buffer = await storage.readDraft(
            record.stagingName
          );

          privateCopyValid =
            buffer.length === record.document?.size;

        } catch {

          privateCopyValid = false;
        }
      }

      const key = record.document?.objectKey;

      if (

        typeof key === 'string' &&

        key.startsWith(
          'publications/documents/'
        )

      ) {

        try {

          storage.validateObjectKey(key);

          publicObjectExists =
            await storage.objectExists(key);

        } catch {

          publicObjectExists = null;
        }
      }

      res.set('Cache-Control', 'no-store');

      res.json({

        success: true,

        data: {

          id: record._id,

          title: record.title,

          status: record.status,

          updatedAt: record.updatedAt,

          privateCopyValid,

          publicObjectExists,

          recommendation: recommendation({

            status: record.status,

            privateCopyValid,

            objectExists: publicObjectExists

          }),

          readOnly: true

        }
      });

    } catch (error) {

      next(error);
    }
  }
);



// NOMADS_PUBLICATIONS_RECOVERY_EXECUTION_V2

const RECOVERY_MINIMUM_AGE_MS = 10 * 60 * 1000;

function recoveryOldEnough(updatedAt) {

  const time = new Date(updatedAt).getTime();

  return Number.isFinite(time) &&
    Date.now() - time >= RECOVERY_MINIMUM_AGE_MS;
}

router.post(

  '/admin/publication-recovery/:id/return-to-draft',

  protect,

  admin,

  async (req, res, next) => {

    function reject(status, message) {

      return res.status(status).json({
        success: false,
        message
      });
    }

    try {

      res.set('Cache-Control', 'no-store');

      if (!validId(req.params.id)) {

        return reject(
          400, 'Invalid publication ID'
        );
      }

      if (req.body?.confirm !== 'RETURN_TO_DRAFT') {

        return reject(
          400, 'Recovery confirmation required'
        );
      }

      const record = await Publication.findById(
        req.params.id
      ).select(
        '+stagingName +document.objectKey'
      );

      if (!record) {

        return reject(
          404, 'Publication not found'
        );
      }

      if (!interruptedStates.includes(record.status)) {

        return reject(
          409, 'No interrupted publication operation'
        );
      }

      if (!recoveryOldEnough(record.updatedAt)) {

        return reject(
          409,
          'Operation is too recent. Recovery is not yet permitted.'
        );
      }

      if (

        !record.stagingName ||

        !record.document?.originalName ||

        record.document?.mimeType !== 'application/pdf' ||

        !Number.isSafeInteger(record.document?.size) ||

        record.document.size < 1 ||

        record.document.size > storage.MAX_PDF_SIZE

      ) {

        return reject(
          409, 'Private document metadata requires review'
        );
      }

      let buffer;

      try {

        buffer = await storage.readDraft(
          record.stagingName
        );

      } catch {

        return reject(
          409, 'Private PDF unavailable or invalid'
        );
      }

      if (buffer.length !== record.document.size) {

        return reject(
          409, 'Private PDF size mismatch'
        );
      }

      const key = record.document?.objectKey;

      if (

        typeof key !== 'string' ||

        !key.startsWith('publications/documents/')

      ) {

        return reject(
          409, 'Invalid storage reference'
        );
      }

      let exists;

      try {

        storage.validateObjectKey(key);

        exists = await storage.objectExists(key);

      } catch {

        return reject(
          503, 'R2 verification failed. Record unchanged.'
        );
      }

      if (exists !== false) {

        return reject(
          409,
          'Public PDF still exists. Manual storage review required.'
        );
      }

      const draft = await Publication.findOneAndUpdate(

        {

          _id: record._id,

          status: record.status,

          updatedAt: record.updatedAt,

          stagingName: record.stagingName,

          'document.objectKey': key

        },

        {

          $set: {

            status: 'DRAFT',

            updatedBy: req.user._id

          },

          $unset: {

            'document.objectKey': 1

          }

        },

        {

          returnDocument: 'after',

          runValidators: true

        }
      );

      if (!draft) {

        return reject(
          409,
          'Publication changed during recovery. Refresh and retry.'
        );
      }

      return res.json({

        success: true,

        message:
          'Publication returned to draft. Original PDF retained.',

        data: draft.toJSON()

      });

    } catch (error) {

      next(error);

    }
  }
);

router.recoveryOldEnough = recoveryOldEnough;

module.exports = router;
