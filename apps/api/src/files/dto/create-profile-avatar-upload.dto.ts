import { IsIn, IsInt, Max, Min } from 'class-validator';

const avatarMimeTypes = ['image/jpeg', 'image/png', 'image/webp'];
const maximumAvatarSizeBytes = 5 * 1024 * 1024;

export class CreateProfileAvatarUploadDto {
  @IsIn(avatarMimeTypes)
  mimeType!: string;

  @IsInt()
  @Min(1)
  @Max(maximumAvatarSizeBytes)
  sizeBytes!: number;
}
