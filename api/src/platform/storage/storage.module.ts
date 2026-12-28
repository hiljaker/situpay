import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InMemoryObjectStorage, OBJECT_STORAGE } from './object-storage';
import { S3ObjectStorage } from './s3-object-storage';

@Global()
@Module({
  providers: [
    {
      provide: OBJECT_STORAGE,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const nodeEnv = config.get<string>('NODE_ENV', 'development');
        if (nodeEnv === 'test') {
          return new InMemoryObjectStorage();
        }
        return new S3ObjectStorage({
          endpoint: config.get<string>('S3_ENDPOINT', 'http://localhost:9010'),
          region: config.get<string>('S3_REGION', 'us-east-1'),
          bucket: config.get<string>('S3_BUCKET', 'situpay-documents'),
          accessKeyId: config.get<string>('S3_ACCESS_KEY_ID', 'situpay'),
          secretAccessKey: config.get<string>('S3_SECRET_ACCESS_KEY', 'situpay-secret'),
          forcePathStyle: config.get<boolean>('S3_FORCE_PATH_STYLE', true),
        });
      },
    },
  ],
  exports: [OBJECT_STORAGE],
})
export class StorageModule {}
