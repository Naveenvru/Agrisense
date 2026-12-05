import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { MarketplaceService } from './marketplace.service';
import {
  AddCartItemDto,
  AdjustInventoryDto,
  AttachImageDto,
  CheckoutDto,
  ConfirmCodPaymentDto,
  CreateListingDto,
  CreatePaymentDto,
  CreateReviewDto,
  ModerateReviewDto,
  SearchListingsDto,
  UpdateCartItemDto,
  UpdateListingDto,
  UpdateListingStatusDto,
  UpdateOrderStatusDto,
  UpdateDeliveryDto,
  VerifyPaymentDto,
} from './dto/marketplace.dto';

interface MarketplaceRequest extends Request {
  user: {
    id: string;
  };
}

@ApiTags('Marketplace')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('marketplace')
export class MarketplaceController {
  constructor(private readonly service: MarketplaceService) {}
  @Get('listings') search(@Query() dto: SearchListingsDto) {
    return this.service.search(dto);
  }
  @Get('listings/:id') listingDetails(@Param('id') id: string) {
    return this.service.listingDetails(id);
  }
  @Get('farmer/listings') farmerListings(@Req() req: MarketplaceRequest) {
    return this.service.farmerListings(req.user.id);
  }
  @Post('farmer/listings') createListing(
    @Req() req: MarketplaceRequest,
    @Body() dto: CreateListingDto,
  ) {
    return this.service.createListing(req.user.id, dto);
  }
  @Patch('farmer/listings/:id') updateListing(
    @Req() req: MarketplaceRequest,
    @Param('id') id: string,
    @Body() dto: UpdateListingDto,
  ) {
    return this.service.updateListing(req.user.id, id, dto);
  }
  @Patch('farmer/listings/:id/status') updateListingStatus(
    @Req() req: MarketplaceRequest,
    @Param('id') id: string,
    @Body() dto: UpdateListingStatusDto,
  ) {
    return this.service.updateListingStatus(req.user.id, id, dto);
  }
  @Post('farmer/listings/:id/inventory') adjustInventory(
    @Req() req: MarketplaceRequest,
    @Param('id') id: string,
    @Body() dto: AdjustInventoryDto,
  ) {
    return this.service.adjustInventory(req.user.id, id, dto);
  }
  @Post('farmer/listings/:id/images') attachImage(
    @Req() req: MarketplaceRequest,
    @Param('id') id: string,
    @Body() dto: AttachImageDto,
  ) {
    return this.service.attachImage(req.user.id, id, dto);
  }
  @Delete('farmer/listings/:id/images/:fileId') removeImage(
    @Req() req: MarketplaceRequest,
    @Param('id') id: string,
    @Param('fileId') fileId: string,
  ) {
    return this.service.removeImage(req.user.id, id, fileId);
  }
  @Get('listings/:id/images') listingImages(@Param('id') id: string) {
    return this.service.listingImages(id);
  }
  @Get('cart') getCart(@Req() req: MarketplaceRequest) {
    return this.service.getCart(req.user.id);
  }
  @Post('cart/items') addToCart(
    @Req() req: MarketplaceRequest,
    @Body() dto: AddCartItemDto,
  ) {
    return this.service.addToCart(req.user.id, dto);
  }
  @Patch('cart/items/:id') updateCartItem(
    @Req() req: MarketplaceRequest,
    @Param('id') id: string,
    @Body() dto: UpdateCartItemDto,
  ) {
    return this.service.updateCartItem(req.user.id, id, dto);
  }
  @Delete('cart/items/:id') removeCartItem(
    @Req() req: MarketplaceRequest,
    @Param('id') id: string,
  ) {
    return this.service.removeCartItem(req.user.id, id);
  }
  @Post('checkout') checkout(
    @Req() req: MarketplaceRequest,
    @Body() dto: CheckoutDto,
  ) {
    return this.service.checkout(req.user.id, dto);
  }
  @Post('orders/:id/payment') createPayment(
    @Req() req: MarketplaceRequest,
    @Param('id') id: string,
    @Body() dto: CreatePaymentDto,
  ) {
    return this.service.createPayment(req.user.id, id, dto);
  }
  @UseGuards(RolesGuard)
  @Roles('admin')
  @Patch('orders/:id/payment') verifyPayment(
    @Req() req: MarketplaceRequest,
    @Param('id') id: string,
    @Body() dto: VerifyPaymentDto,
  ) {
    return this.service.verifyPayment(req.user.id, id, dto);
  }
  @Post('orders/:id/payment/confirm-cod') confirmCodPayment(
    @Req() req: MarketplaceRequest,
    @Param('id') id: string,
    @Body() dto: ConfirmCodPaymentDto,
  ) {
    return this.service.confirmCodPayment(req.user.id, id, dto);
  }
  @Post('orders/:id/reviews') createReview(
    @Req() req: MarketplaceRequest,
    @Param('id') id: string,
    @Body() dto: CreateReviewDto,
  ) {
    return this.service.createReview(req.user.id, id, dto);
  }
  @Get('orders') customerOrders(@Req() req: MarketplaceRequest) {
    return this.service.customerOrders(req.user.id);
  }
  @Patch('orders/:id/cancel') cancelOrder(
    @Req() req: MarketplaceRequest,
    @Param('id') id: string,
  ) {
    return this.service.cancelCustomerOrder(req.user.id, id);
  }
  @Get('farmer/orders') farmerOrders(@Req() req: MarketplaceRequest) {
    return this.service.farmerOrders(req.user.id);
  }
  @Patch('farmer/orders/:id/status') updateOrderStatus(
    @Req() req: MarketplaceRequest,
    @Param('id') id: string,
    @Body() dto: UpdateOrderStatusDto,
  ) {
    return this.service.updateOrderStatus(req.user.id, id, dto);
  }
  @Patch('farmer/orders/:id/delivery') updateDelivery(
    @Req() req: MarketplaceRequest,
    @Param('id') id: string,
    @Body() dto: UpdateDeliveryDto,
  ) {
    return this.service.updateDelivery(req.user.id, id, dto);
  }
  @UseGuards(RolesGuard)
  @Roles('admin')
  @Get('admin/orders') adminOrders(@Req() req: MarketplaceRequest) {
    return this.service.adminOrders(req.user.id);
  }
  @UseGuards(RolesGuard)
  @Roles('admin')
  @Patch('admin/listings/:id/status') moderateListing(
    @Req() req: MarketplaceRequest,
    @Param('id') id: string,
    @Body() dto: UpdateListingStatusDto,
  ) {
    return this.service.moderateListing(req.user.id, id, dto);
  }
  @UseGuards(RolesGuard)
  @Roles('admin')
  @Patch('admin/reviews/:id/status') moderateReview(
    @Req() req: MarketplaceRequest,
    @Param('id') id: string,
    @Body() dto: ModerateReviewDto,
  ) {
    return this.service.moderateReview(req.user.id, id, dto);
  }
}
