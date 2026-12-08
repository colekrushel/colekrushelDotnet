in vec2 TexCoords;

uniform sampler2D tDiffuse;
uniform float uTime;
uniform float uIntensity;
uniform vec2  uResolution;

out vec4 fragColor;



//rand generator
float rand(vec2 co) {
  return fract(sin(dot(co.xy, vec2(12.9898, 78.233))) * 43758.5453);
}

//rand for 3 inputs
float rand3(vec3 inputs) {
    vec3 p3 = fract(inputs * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

//divide screen into squares

void main() {
  float aspect = uResolution.x / uResolution.y;
  vec2 uv = vec2(TexCoords.x * aspect, TexCoords.y);

  //screen output is held in tDiffuse

  float timeStep = floor(uTime * 5.0);

  //glitch effect: randomly create groups of triangles around screen out of the selected pixel color 

  float cellSize = 20.0;

  float squareX = floor(uv.x * cellSize );
  float squareY = floor(uv.y * cellSize );
  float cellHash = rand3(vec3(squareX, squareY, timeStep));
  
  vec3 color = texture(tDiffuse, TexCoords).rgb;

  //only create squares randomly 
  if(cellHash < uIntensity){
    //skew onto triangular grids to get equilateral triangles?
    //...

    float localx = fract(uv.x * cellSize);
    float localy = fract(uv.y * cellSize);
    //create triangle by dividing square in half 
    if(localx < localy){
      //sample color from center of upper left tri
      color = texture(tDiffuse, vec2((squareX + 1.0/3.0) / cellSize / aspect, (squareY + 2.0/3.0) / cellSize )).rgb;
    } else {
      //sample color from center of bottom right tri
      color = texture(tDiffuse, vec2((squareX + 2.0/3.0) / cellSize / aspect, (squareY + 1.0/3.0) / cellSize )).rgb;
    }
  }

  
  fragColor = vec4(color, 1.0);

}
