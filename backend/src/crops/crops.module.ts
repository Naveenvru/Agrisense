import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Crop } from './crop.entity';
import { CropAgronomicProfile } from './crop-agronomic-profile.entity';
import { CropsService } from './crops.service';
import { CropsController } from './crops.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Crop, CropAgronomicProfile])],
  controllers: [CropsController],
  providers: [CropsService],
  exports: [CropsService],
})
export class CropsModule {}
