import { CreateBucketCommand, HeadBucketCommand, PutBucketCorsCommand, PutBucketPolicyCommand, S3Client } from '@aws-sdk/client-s3'
import type { Env } from '../core/env.js'

/** Makes a bucket ready for uploads from the browser. Safe to run again. */
export async function setupStorage(env: Env, makePublic: boolean): Promise<string[]> {
  if (!env.S3_BUCKET) throw new Error('S3 is not configured; files are stored in MEDIA_DIR')
  if (!env.SITE_URL) throw new Error('Set SITE_URL: uploads are only allowed from that address')
  const Bucket = env.S3_BUCKET
  const s3 = new S3Client({ region: env.S3_REGION, endpoint: env.S3_ENDPOINT, forcePathStyle: env.S3_FORCE_PATH_STYLE, credentials: { accessKeyId: env.S3_ACCESS_KEY_ID!, secretAccessKey: env.S3_SECRET_ACCESS_KEY! } })
  const done: string[] = []

  try { await s3.send(new HeadBucketCommand({ Bucket })) } catch (error: any) {
    if (error?.$metadata?.httpStatusCode !== 404) throw error
    await s3.send(new CreateBucketCommand({ Bucket }))
    done.push(`Created bucket ${Bucket}`)
  }
  const origin = new URL(env.SITE_URL).origin
  await s3.send(new PutBucketCorsCommand({ Bucket, CORSConfiguration: { CORSRules: [{ AllowedOrigins: [origin], AllowedMethods: ['PUT', 'GET'], AllowedHeaders: ['content-type'], MaxAgeSeconds: 3600 }] } }))
  done.push(`Allowed uploads from ${origin}`)
  if (makePublic) {
    await s3.send(new PutBucketPolicyCommand({ Bucket, Policy: JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: '*', Action: ['s3:GetObject'], Resource: [`arn:aws:s3:::${Bucket}/*`] }] }) }))
    done.push('Files are publicly readable')
  }
  return done
}
