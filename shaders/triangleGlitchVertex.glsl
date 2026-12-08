out vec2 TexCoords;

void main() {
  //pass to fragment
  TexCoords = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
