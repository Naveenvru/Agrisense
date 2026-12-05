import {
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { UserRole } from '../users/user.entity';
import { ParcelFeaturesService } from './parcel-features.service';

@ApiTags('Parcel Features')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('parcel-features')
export class ParcelFeaturesController {
  constructor(private readonly parcelFeaturesService: ParcelFeaturesService) {}

  @Get(':parcelId')
  @ApiOperation({
    summary: 'Get integrated, provenance-preserved soil, weather, climate, and IST agricultural features for an owned parcel',
  })
  @ApiQuery({ name: 'season', required: false, enum: ['Kharif', 'Rabi', 'Summer', 'Year-round'] })
  async getFeatures(
    @Param('parcelId') parcelId: string,
    @Req() req: any,
    @Query('season') season?: 'Kharif' | 'Rabi' | 'Summer' | 'Year-round',
  ) {
    return this.parcelFeaturesService.getParcelFeatures(parcelId, req.user.id, { season });
  }

  @Post(':parcelId/refresh')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.FARMER, UserRole.ADMIN)
  @ApiOperation({
    summary: 'Refresh and persist unified soil and weather features for an owned parcel',
  })
  async refreshFeatures(
    @Param('parcelId') parcelId: string,
    @Req() req: any,
    @Query('season') season?: 'Kharif' | 'Rabi' | 'Summer' | 'Year-round',
  ) {
    return this.parcelFeaturesService.getParcelFeatures(parcelId, req.user.id, {
      refresh: true,
      season,
    });
  }
}
